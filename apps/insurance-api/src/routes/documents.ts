import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { claimVisible, policyVisible } from '../access';
import { config } from '../config';
import { query, tx } from '../db';
import { conflict, notFound, unprocessable } from '../errors';
import { route } from '../http';
import type { AuthUser } from '../http';
import { ALLOWED_TYPES, storage } from '../integrations/storage';
import { enqueue } from '../jobs';
import { evidenceStatus } from '../claims/service';
import { transition } from '../claims/stateMachine';

export const router = Router();

const UPLOADABLE = ['Draft', 'Incomplete', 'Awaiting Evidence', 'Pending Assignment', 'Assigned', 'Under Review', 'Appeal Submitted', 'Appeal Under Review'];

/** Resource-level document authorization. Documents are private: owner, owner's agent, or the ASSIGNED claims officer. */
export async function canAccessDocument(u: AuthUser, doc: any): Promise<boolean> {
  if (doc.claim_id) {
    const cl = (await query('SELECT claimant_id, assigned_to FROM claims WHERE id=$1', [doc.claim_id])).rows[0];
    if (!cl) return false;
    if (u.role === 'policyholder') return cl.claimant_id === u.id;
    if (u.role === 'agent') return (await query('SELECT 1 FROM users WHERE id=$1 AND agent_id=$2', [cl.claimant_id, u.id])).rowCount! > 0;
    if (u.role === 'claims_officer') return cl.assigned_to === u.id;
    return false; // finance, underwriter, administrator: never
  }
  if (doc.policy_id) {
    const p = policyVisible(u, 'p', 2);
    if (!['policyholder', 'agent'].includes(u.role)) return false;
    return (await query(`SELECT 1 FROM policies p WHERE p.id=$1 AND ${p.sql}`, [doc.policy_id, ...p.params])).rowCount! > 0;
  }
  return doc.owner_id === u.id;
}

const uploadBody = z.object({
  claimId: z.string().uuid().optional(), policyId: z.string().uuid().optional(),
  kind: z.string().regex(/^[a-z_]{3,40}$/), filename: z.string().min(1).max(200),
  contentType: z.string().max(100), contentBase64: z.string().min(4),
}).refine((b) => !!b.claimId !== !!b.policyId, 'Provide exactly one of claimId or policyId');

route(router, { method: 'post', path: '/documents', tag: 'Evidence', summary: 'Upload a document (type allow-list, size limit, magic-byte check, private storage)', perm: 'document:upload', body: uploadBody },
  async (req, res) => {
    const b = req.parsedBody; const u = req.ctx.user!;
    const validator = ALLOWED_TYPES[b.contentType];
    if (!validator) throw unprocessable('UNSUPPORTED_FILE_TYPE', `Allowed types: ${Object.keys(ALLOWED_TYPES).join(', ')}`);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b.contentBase64)) throw unprocessable('INVALID_ENCODING', 'contentBase64 must be valid base64');
    const data = Buffer.from(b.contentBase64, 'base64');
    if (data.length === 0 || data.length > config.maxUploadBytes) throw unprocessable('FILE_TOO_LARGE', `File must be 1 byte to ${config.maxUploadBytes} bytes`);
    if (!validator(data)) throw unprocessable('CONTENT_MISMATCH', 'File content does not match the declared type');
    const safeName = (b.filename.split(/[\\/]/).pop() ?? 'file').replace(/[^\w.\- ]/g, '_').slice(0, 100);
    const sha = crypto.createHash('sha256').update(data).digest('hex');

    const doc = await tx(async (c) => {
      let owner: string; let claim: any = null;
      if (b.claimId) {
        const p = claimVisible(u, 'c', 2);
        claim = (await c.query(`SELECT c.* FROM claims c WHERE c.id=$1 AND ${p.sql} FOR UPDATE OF c`, [b.claimId, ...p.params])).rows[0];
        if (!claim) throw notFound('Claim');
        if (u.role === 'claims_officer' && claim.assigned_to !== u.id) throw notFound('Claim');
        if (!UPLOADABLE.includes(claim.status)) throw conflict('CLAIM_LOCKED', `Documents cannot be added while the claim is '${claim.status}'`);
        owner = claim.claimant_id;
        const dup = (await c.query('SELECT * FROM documents WHERE claim_id=$1 AND kind=$2 AND sha256=$3', [claim.id, b.kind, sha])).rows[0];
        if (dup) return { doc: dup, created: false };
      } else {
        const p = policyVisible(u, 'p', 2);
        const pol = (await c.query(`SELECT p.* FROM policies p WHERE p.id=$1 AND ${p.sql}`, [b.policyId, ...p.params])).rows[0];
        if (!pol) throw notFound('Policy');
        owner = pol.holder_id;
      }
      const key = await storage.put(data);
      const ver = (await c.query(`SELECT COALESCE(max(version),0)+1 v, (array_agg(id ORDER BY version DESC))[1] AS prev FROM documents WHERE kind=$3 AND (claim_id=$1 OR policy_id=$2)`, [b.claimId ?? null, b.policyId ?? null, b.kind])).rows[0];
      const d = (await c.query(
        `INSERT INTO documents(owner_id, claim_id, policy_id, kind, filename, content_type, size_bytes, sha256, storage_key, version, supersedes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, kind, filename, content_type, size_bytes, status, version, created_at`,
        [owner, b.claimId ?? null, b.policyId ?? null, b.kind, safeName, b.contentType, data.length, sha, key, ver.v, ver.prev])).rows[0];
      await enqueue(c, 'process_document', { documentId: d.id }, `doc-${d.id}`);
      await audit(c, req.ctx, 'document.upload', 'document', d.id, { claimId: b.claimId, policyId: b.policyId, kind: b.kind, size: data.length });
      if (claim) { // evidence arrival drives the workflow
        if (claim.status === 'Incomplete' && (await evidenceStatus(c, claim)).complete)
          await transition(c, req.ctx, claim.id, 'Pending Assignment', { system: true, reason: 'Evidence complete', documentIds: [d.id] });
        else if (claim.status === 'Awaiting Evidence')
          await transition(c, req.ctx, claim.id, 'Under Review', { system: true, reason: 'Evidence received', documentIds: [d.id] });
      }
      return { doc: d, created: true };
    });
    res.status(doc.created ? 201 : 200).json({ data: doc.doc });
  });

route(router, { method: 'get', path: '/documents', tag: 'Evidence', summary: 'List document metadata for a claim or policy you may access', perm: 'document:read',
  // INC-4: exactly one target. Combining claimId+policyId let callers read the OTHER target's documents without authorization.
  query: z.object({ claimId: z.string().uuid().optional(), policyId: z.string().uuid().optional() }).refine((q) => !!q.claimId !== !!q.policyId, 'Provide exactly one of claimId or policyId') },
  async (req) => {
    const q = req.parsedQuery; const u = req.ctx.user!;
    const probe = { claim_id: q.claimId ?? null, policy_id: q.policyId ?? null, owner_id: '' };
    if (!(await canAccessDocument(u, probe))) throw notFound('Resource');
    const { rows } = await query(`SELECT id, kind, filename, content_type, size_bytes, status, version, created_at FROM documents WHERE ${q.claimId ? 'claim_id=$1' : 'policy_id=$1'} ORDER BY created_at`, [q.claimId ?? q.policyId]);
    return rows;
  });

route(router, { method: 'get', path: '/documents/:id/download', tag: 'Evidence', summary: 'Authorized download (every attempt is logged, including denials)', perm: 'document:read' },
  async (req, res) => {
    const u = req.ctx.user!;
    const idOk = /^[0-9a-f-]{36}$/.test(req.params.id);
    const doc = idOk ? (await query('SELECT * FROM documents WHERE id=$1', [req.params.id])).rows[0] : null;
    const allowed = doc ? await canAccessDocument(u, doc) : false;
    if (doc) await query('INSERT INTO document_access_log(document_id, actor_id, actor_role, allowed, request_id) VALUES ($1,$2,$3,$4,$5)', [doc.id, u.id, u.role, allowed, req.ctx.requestId]);
    if (!doc || !allowed) throw notFound('Document'); // same answer for "missing" and "forbidden": no enumeration
    const data = await storage.get(doc.storage_key);
    res.setHeader('content-type', doc.content_type);
    res.setHeader('content-disposition', `attachment; filename="${doc.filename}"`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cache-control', 'private, no-store');
    res.send(data);
  });
