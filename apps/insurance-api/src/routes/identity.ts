import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { query } from '../db';
import { route } from '../http';

export const router = Router();

/** IDENTITY VERIFICATION — MOCK provider (no real KYC vendor, no real documents). Deterministic synthetic outcomes:
 *  id ending "-FAIL" => failed, "-PEND" => pending, anything else => verified. */
export const mockIdentityProvider = {
  name: 'mock-kyc',
  async verify(nationalId: string) {
    const status = /-FAIL$/i.test(nationalId) ? 'failed' : /-PEND$/i.test(nationalId) ? 'pending' : 'verified';
    return { status, providerRef: 'kyc_' + Buffer.from(nationalId).toString('hex').slice(0, 16) } as const;
  },
};

route(router, { method: 'post', path: '/identity/verify', tag: 'Integrations', summary: 'MOCK identity verification for the signed-in policyholder (synthetic IDs only)', perm: 'quote:create',
  body: z.object({ nationalId: z.string().trim().min(4).max(20) }) },
  async (req, res) => {
    const r = await mockIdentityProvider.verify(req.parsedBody.nationalId);
    const row = (await query(`INSERT INTO identity_verifications(user_id, provider_ref, status) VALUES ($1,$2,$3) RETURNING id, status, created_at`, [req.ctx.user!.id, r.providerRef, r.status])).rows[0];
    await audit(null, req.ctx, 'identity.verify', 'user', req.ctx.user!.id, { status: r.status });
    res.status(201).json({ data: { ...row, provider: 'mock-kyc (MOCK)' } });
  });

route(router, { method: 'get', path: '/identity/status', tag: 'Integrations', summary: 'Latest identity verification result for me', perm: 'quote:create' },
  async (req) => (await query('SELECT status, created_at FROM identity_verifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [req.ctx.user!.id])).rows[0] ?? { status: 'none' });
