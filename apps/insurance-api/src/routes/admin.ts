import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { claimVisible, policyVisible, quoteVisible } from '../access';
import { hashPassword, permissionMatrix, revokeAllSessions } from '../auth';
import { config } from '../config';
import { query } from '../db';
import { AppError, forbidden, notFound } from '../errors';
import { pageQuery, paged, route } from '../http';
import { requeueFailed } from '../jobs';
import { log } from '../logger';
import { auditPremiums, findDuplicatePayouts } from '../domain/premiumAudit';

export const router = Router();
const ROLES = ['policyholder', 'agent', 'underwriter', 'claims_officer', 'finance_officer', 'administrator'] as const;
const safeUser = 'id, email, full_name, role, agent_id, region, active, created_at';

route(router, { method: 'get', path: '/admin/users', tag: 'Admin', summary: 'List users', perm: 'user:manage', query: pageQuery.extend({ role: z.enum(ROLES).optional() }) },
  async (req, res) => {
    const q = req.parsedQuery;
    const total = (await query(`SELECT count(*)::int n FROM users WHERE ($1::text IS NULL OR role=$1)`, [q.role ?? null])).rows[0].n;
    const { rows } = await query(`SELECT ${safeUser} FROM users WHERE ($1::text IS NULL OR role=$1) ORDER BY created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, [q.role ?? null]);
    res.json(paged(rows, total, q));
  });

route(router, { method: 'post', path: '/admin/users', tag: 'Admin', summary: 'Create a user (admin cannot create other administrators without audit trail)', perm: 'user:manage',
  body: z.object({ email: z.string().email().max(200), password: z.string().min(10).max(100), fullName: z.string().min(2).max(120), role: z.enum(ROLES),
    agentId: z.string().uuid().optional(), region: z.string().max(20).optional() }) },
  async (req, res) => {
    const b = req.parsedBody;
    if (b.agentId) { const a = await query(`SELECT 1 FROM users WHERE id=$1 AND role='agent'`, [b.agentId]); if (!a.rowCount) throw new AppError(422, 'INVALID_AGENT', 'agentId must reference an agent'); }
    try {
      const r = await query(`INSERT INTO users(email, password_hash, full_name, role, agent_id, region) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${safeUser}`,
        [b.email.toLowerCase(), await hashPassword(b.password), b.fullName, b.role, b.agentId ?? null, b.region ?? null]);
      await audit(null, req.ctx, 'user.create', 'user', r.rows[0].id, { role: b.role });
      res.status(201).json({ data: r.rows[0] });
    } catch (e: any) { if (e.code === '23505') throw new AppError(409, 'EMAIL_TAKEN', 'Email already registered'); throw e; }
  });

route(router, { method: 'patch', path: '/admin/users/:id', tag: 'Admin', summary: 'Change role / activate / deactivate (deactivation revokes sessions immediately)', perm: 'user:manage',
  body: z.object({ role: z.enum(ROLES).optional(), active: z.boolean().optional() }) },
  async (req) => {
    const b = req.parsedBody;
    if (req.params.id === req.ctx.user!.id) throw forbidden('Administrators cannot change their own role or status');
    const r = await query(`UPDATE users SET role=COALESCE($2, role), active=COALESCE($3, active) WHERE id=$1 RETURNING ${safeUser}`, [req.params.id, b.role ?? null, b.active ?? null]);
    if (!r.rows[0]) throw notFound('User');
    if (b.active === false || b.role) await revokeAllSessions(req.params.id);
    await audit(null, req.ctx, 'user.update', 'user', req.params.id, b);
    return r.rows[0];
  });

route(router, { method: 'get', path: '/admin/permissions', tag: 'Admin', summary: 'Role-permission matrix', perm: 'user:manage' }, async () => permissionMatrix());

route(router, { method: 'get', path: '/admin/audit', tag: 'Audit', summary: 'Audit trail (append-only), filterable', perm: 'audit:read',
  query: pageQuery.extend({ entityType: z.string().optional(), entityId: z.string().optional(), action: z.string().optional() }) },
  async (req, res) => {
    const q = req.parsedQuery;
    const w = `($1::text IS NULL OR entity_type=$1) AND ($2::text IS NULL OR entity_id=$2) AND ($3::text IS NULL OR action LIKE $3 || '%')`;
    const p = [q.entityType ?? null, q.entityId ?? null, q.action ?? null];
    const total = (await query(`SELECT count(*)::int n FROM audit_logs WHERE ${w}`, p)).rows[0].n;
    const { rows } = await query(`SELECT id, at, actor_id, actor_role, action, entity_type, entity_id, detail, request_id FROM audit_logs WHERE ${w} ORDER BY id DESC LIMIT ${q.limit} OFFSET ${q.offset}`, p);
    res.json(paged(rows, total, q));
  });

route(router, { method: 'get', path: '/admin/jobs', tag: 'Admin', summary: 'Background job status (failed jobs can be requeued)', perm: 'jobs:manage' },
  async () => ({
    byStatus: (await query(`SELECT status, count(*)::int n FROM jobs GROUP BY status`)).rows,
    failed: (await query(`SELECT id, type, attempts, last_error, updated_at FROM jobs WHERE status='failed' ORDER BY id DESC LIMIT 50`)).rows,
  }));
route(router, { method: 'post', path: '/admin/jobs/requeue-failed', tag: 'Admin', summary: 'Controlled recovery: requeue failed jobs', perm: 'jobs:manage', body: z.object({ id: z.number().int().optional() }) },
  async (req) => { const n = await requeueFailed(req.parsedBody.id); await audit(null, req.ctx, 'jobs.requeue', 'job', null, { n }); return { requeued: n }; });

route(router, { method: 'get', path: '/staff/claims-officers', tag: 'Claims', summary: 'Claims officers (for assignment)', perm: 'claim:assign' },
  async () => (await query(`SELECT id, full_name FROM users WHERE role='claims_officer' AND active ORDER BY full_name`)).rows);

route(router, { method: 'get', path: '/customers', tag: 'Agent', summary: 'Agent: my assigned customers', perm: 'quote:create', query: pageQuery.extend({ search: z.string().max(60).optional() }) },
  async (req, res) => {
    const u = req.ctx.user!; const q = req.parsedQuery;
    if (u.role !== 'agent') throw forbidden('Agents only');
    const s = q.search ? `%${q.search.replace(/[%_]/g, '')}%` : null;
    const total = (await query(`SELECT count(*)::int n FROM users WHERE agent_id=$1 AND ($2::text IS NULL OR full_name ILIKE $2 OR email ILIKE $2)`, [u.id, s])).rows[0].n;
    const { rows } = await query(`SELECT id, full_name, email, region FROM users WHERE agent_id=$1 AND ($2::text IS NULL OR full_name ILIKE $2 OR email ILIKE $2) ORDER BY full_name LIMIT ${q.limit} OFFSET ${q.offset}`, [u.id, s]);
    res.json(paged(rows, total, q));
  });

// ---------- reports ----------
route(router, { method: 'get', path: '/reports/summary', tag: 'Reports', summary: 'Aggregate counts/amounts, scoped to what the caller may see', perm: 'report:read' },
  async (req) => {
    const u = req.ctx.user!;
    const qv = quoteVisible(u, 'q', 1), pv = policyVisible(u, 'p', 1), cv = claimVisible(u, 'c', 1);
    const [qs, ps, cs, st] = await Promise.all([
      query(`SELECT status, count(*)::int n FROM quotes q WHERE ${qv.sql} GROUP BY status`, qv.params),
      query(`SELECT status, count(*)::int n, COALESCE(sum(premium),0)::text premium FROM policies p WHERE ${pv.sql} GROUP BY status`, pv.params),
      query(`SELECT status, count(*)::int n FROM claims c WHERE ${cv.sql} GROUP BY status`, cv.params),
      ['finance_officer', 'administrator'].includes(u.role)
        ? query(`SELECT status, count(*)::int n, COALESCE(sum(amount),0)::text amount FROM settlements GROUP BY status`) : Promise.resolve({ rows: [] }),
    ]);
    return { quotes: qs.rows, policies: ps.rows, claims: cs.rows, settlements: st.rows };
  });

route(router, { method: 'get', path: '/internal/claims-export', tag: 'Internal', summary: 'Service-to-service: de-identified claim facts for the analytics service (x-internal-token)', auth: 'internal' },
  async () => (await analyticsRows()));

async function analyticsRows() {
  const { rows } = await query(`
    SELECT md5(c.id::text) AS claim_ref, pr.code AS product, COALESCE(u.region,'UNKNOWN') AS region, c.cause_code AS cause,
           c.amount_claimed::text AS amount_claimed, c.approved_amount::text AS approved_amount, c.status, c.decision,
           c.created_at AS submitted_at, c.updated_at,
           (SELECT min(at) FROM claim_events e WHERE e.claim_id=c.id AND e.to_state IN ('Approved','Rejected')) AS decided_at,
           (SELECT s.paid_at FROM settlements s WHERE s.claim_id=c.id) AS paid_at
      FROM claims c JOIN policies po ON po.id=c.policy_id JOIN products pr ON pr.id=po.product_id JOIN users u ON u.id=c.claimant_id
     WHERE c.status <> 'Draft' ORDER BY c.created_at LIMIT 5000`);
  return rows;
}

route(router, { method: 'get', path: '/reports/analytics', tag: 'Reports', summary: 'Claims analytics (informational only; computed by the FastAPI analytics service)', perm: 'report:read' },
  async (req) => {
    if (!['administrator', 'claims_officer', 'finance_officer'].includes(req.ctx.user!.role)) throw forbidden();
    const rows = await analyticsRows();
    try {
      const r = await fetch(config.analyticsUrl + '/v1/analyze', { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': req.ctx.requestId },
        body: JSON.stringify({ claims: rows }), signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`analytics ${r.status}`);
      return await r.json();
    } catch (e: any) {
      log.warn('analytics unavailable', { err: e.message, requestId: req.ctx.requestId });
      throw new AppError(503, 'ANALYTICS_UNAVAILABLE', 'Analytics service is temporarily unavailable');
    }
  });

route(router, { method: 'get', path: '/admin/integrity', tag: 'Audit', summary: 'Integrity checks: premiums reproducible under pinned rules; no duplicate approvals/payouts', perm: 'audit:read' },
  async () => ({ premiums: await auditPremiums(500), duplicatePayouts: await findDuplicatePayouts() }));
