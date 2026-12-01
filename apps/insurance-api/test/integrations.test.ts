import { beforeAll, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { handlers } from '../src/handlers';
import { drain, enqueue, requeueFailed, runOne } from '../src/jobs';
import { sandboxMessaging } from '../src/notifications';
import { signWebhook, verifyWebhook } from '../src/integrations/payments';
import { buildOpenApi } from '../src/openapi';
import { registry } from '../src/http';
import { EMAILS, approvedClaim, as, http, key, setup, submittedClaim } from './helpers';

beforeAll(setup);

describe('webhook signature verification', () => {
  const body = JSON.stringify({ id: 'evt_x1', type: 'payment.succeeded', data: { provider_ref: 'sbx_nonexistent', amount: '1.00' } });
  const post = (b: string, sig?: string) => http().post('/api/v1/webhooks/payments').set('content-type', 'application/json').set(sig ? { 'x-insurecore-signature': sig } : {}).send(b);

  it('rejects missing, malformed, wrong-secret, tampered and stale signatures', async () => {
    expect((await post(body)).status).toBe(401);
    expect((await post(body, 'garbage')).status).toBe(401);
    expect((await post(body, signWebhook(body, undefined, 'wrong-secret'))).status).toBe(401);
    expect((await post(body.replace('1.00', '9999.00'), signWebhook(body))).status).toBe(401); // tampered body
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect((await post(body, signWebhook(body, old))).status).toBe(401);                       // replay window
    expect(verifyWebhook(body, signWebhook(body))).toBe(true);
  });
  it('accepts a valid signature; unknown references are acknowledged but flagged; duplicates ignored', async () => {
    const r = await post(body, signWebhook(body));
    expect(r.status).toBe(200); expect(r.body.result).toBe('unknown_reference');
    expect((await post(body, signWebhook(body))).body.result).toBe('duplicate_ignored');
  });
  it('rejects a validly-signed but malformed event (400) and an amount mismatch (409, nothing applied)', async () => {
    const bad = JSON.stringify({ id: 'evt_bad', type: 'payment.refunded', data: {} });
    expect((await post(bad, signWebhook(bad))).status).toBe(400);
    const c = await approvedClaim(); const fin = await as(EMAILS.finance);
    await http().post(`/api/v1/settlements/${c.settlementId}/approve`).set(fin).expect(200);
    const pay = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(fin).set('Idempotency-Key', key()).send();
    const mm = JSON.stringify({ id: 'evt_mm', type: 'payment.succeeded', data: { provider_ref: pay.body.data.provider_ref, amount: '1.00' } });
    const r = await post(mm, signWebhook(mm));
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('AMOUNT_MISMATCH');
    expect((await query('SELECT status FROM payment_attempts WHERE id=$1', [pay.body.data.id])).rows[0].status).toBe('pending');
    expect((await query(`SELECT count(*)::int n FROM webhook_events WHERE event_id='evt_mm'`)).rows[0].n).toBe(0); // rolled back so a corrected event can be processed
  });
});

describe('background jobs: retry, dead-letter, recovery', () => {
  it('notification delivery retries with backoff, then succeeds (idempotent)', async () => {
    await query(`DELETE FROM jobs`);
    const c = await submittedClaim();
    const pending = (await query(`SELECT id FROM notifications WHERE user_id=(SELECT claimant_id FROM claims WHERE id=$1) AND channel='email' AND status='queued' AND id IN (SELECT (payload->>'id')::bigint FROM jobs WHERE type='deliver_notification')`, [c.claimId])).rows;
    expect(pending.length).toBeGreaterThan(0);
    sandboxMessaging.failNext = 2;
    expect(await runOne(handlers)).toBe(true);
    const failed = (await query(`SELECT attempts, status, last_error FROM jobs WHERE type='deliver_notification' ORDER BY id LIMIT 1`)).rows[0];
    expect(failed.status).toBe('queued'); expect(failed.attempts).toBe(1); expect(failed.last_error).toMatch(/unavailable/);
    await query(`UPDATE jobs SET run_at = now()`); await drain(handlers);
    await query(`UPDATE jobs SET run_at = now()`); await drain(handlers);
    expect((await query(`SELECT count(*)::int n FROM jobs WHERE status IN ('queued','running','failed')`)).rows[0].n).toBe(0);
    expect((await query(`SELECT count(*)::int n FROM notifications WHERE status='queued' AND id = ANY($1)`, [pending.map((x) => x.id)])).rows[0].n).toBe(0);
  });

  it('a job that keeps failing is dead-lettered (failed) and can be requeued by an administrator', async () => {
    await query(`DELETE FROM jobs`);
    await enqueue(null, 'always_fails', {}, 'dl-1');
    await query(`UPDATE jobs SET max_attempts=2`);
    const h = { always_fails: async () => { throw new Error('boom'); } };
    await runOne(h); await query(`UPDATE jobs SET run_at=now()`); await runOne(h);
    const j = (await query(`SELECT status, attempts FROM jobs`)).rows[0]; expect(j).toMatchObject({ status: 'failed', attempts: 2 });
    const admin = await as(EMAILS.admin);
    expect((await http().get('/api/v1/admin/jobs').set(admin)).body.data.failed.length).toBe(1);
    expect((await http().post('/api/v1/admin/jobs/requeue-failed').set(admin).send({})).body.data.requeued).toBe(1);
    expect((await requeueFailed())).toBe(0);
    expect((await http().get('/api/v1/admin/jobs').set(await as(EMAILS.holder))).status).toBe(403);
  });

  it('enqueue is de-duplicated; stale running jobs are recovered after a crash', async () => {
    await query(`DELETE FROM jobs`);
    await enqueue(null, 'x', {}, 'same'); await enqueue(null, 'x', {}, 'same');
    expect((await query('SELECT count(*)::int n FROM jobs')).rows[0].n).toBe(1);
    await query(`UPDATE jobs SET status='running', updated_at = now() - interval '10 minutes'`); // worker died mid-job
    const { recoverStale } = await import('../src/jobs');
    expect(await recoverStale(5)).toBe(1);
    expect((await query(`SELECT status FROM jobs`)).rows[0].status).toBe('queued');
  });

  it('document processing job verifies stored bytes; expiry sweepers run', async () => {
    await query(`DELETE FROM jobs`);
    const c = await submittedClaim();
    await drain(handlers);
    const docs = (await query(`SELECT status FROM documents WHERE claim_id=$1`, [c.claimId])).rows;
    expect(docs.every((d) => d.status === 'processed')).toBe(true);
    await query(`UPDATE policies SET effective_date=current_date-400, expiration_date=current_date-35 WHERE id=$1`, [c.policyId]);
    await handlers.expire_policies({}, { id: 0, attempts: 1 });
    expect((await query('SELECT status FROM policies WHERE id=$1', [c.policyId])).rows[0].status).toBe('expired');
    const p = await http().get(`/api/v1/policies/${c.policyId}`).set(c.h);
    expect(p.body.data.effective_status).toBe('expired');
  });
});

describe('identity verification (MOCK provider)', () => {
  it('returns deterministic synthetic outcomes, including a failure scenario', async () => {
    const h = await as(EMAILS.holder);
    expect((await http().post('/api/v1/identity/verify').set(h).send({ nationalId: 'SYN-100200' })).body.data.status).toBe('verified');
    expect((await http().post('/api/v1/identity/verify').set(h).send({ nationalId: 'SYN-100200-FAIL' })).body.data.status).toBe('failed');
    expect((await http().post('/api/v1/identity/verify').set(h).send({ nationalId: 'SYN-100200-PEND' })).body.data.status).toBe('pending');
    expect((await http().post('/api/v1/identity/verify').set(h).send({ nationalId: 'x' })).status).toBe(400);
    expect((await http().get('/api/v1/identity/status').set(h)).body.data.status).toBe('pending');
  });
});

describe('API contract', () => {
  it('every registered route is documented in the generated OpenAPI spec', async () => {
    const spec = buildOpenApi();
    for (const r of registry) {
      const p = r.fullPath.replace(/:(\w+)/g, '{$1}');
      expect(spec.paths[p]?.[r.method], `${r.method} ${p}`).toBeTruthy();
    }
    expect(Object.keys(spec.paths).length).toBeGreaterThan(40);
    const served = await http().get('/api/v1/openapi.json');
    expect(served.body.openapi).toBe('3.1.0');
  });
  it('errors have the consistent shape and unknown routes 404 without internals', async () => {
    const r = await http().get('/api/v1/nope');
    expect(r.status).toBe(404); expect(r.body.error).toMatchObject({ code: 'NOT_FOUND' }); expect(r.body.error.requestId).toBeTruthy();
    const echo = await http().get('/api/v1/auth/me').set('x-request-id', 'trace-123');
    expect(echo.headers['x-request-id']).toBe('trace-123');
  });
  it('public catalog and anonymous quote preview work without auth', async () => {
    const prods = await http().get('/api/v1/products');
    expect(prods.status).toBe(200); expect(prods.body.data.length).toBe(4);
    const p = prods.body.data.find((x: any) => x.code === 'AUTO-STD');
    const today = (await query('SELECT current_date::text d')).rows[0].d;
    const end = (await query(`SELECT (current_date + 365)::text d`)).rows[0].d;
    const prev = await http().post('/api/v1/public/quote-preview').send({ productId: p.id, termStart: today, termEnd: end,
      applicant: { fullName: 'Anon Visitor', dateOfBirth: '1990-01-01', region: 'WEST' }, selections: [{ coverageId: p.coverages[0].id, limit: '10000.00', deductible: '250.00' }] });
    expect(prev.status).toBe(200); expect(prev.body.data.premium.premium).toMatch(/^\d+\.\d{2}$/);
    expect((await query(`SELECT count(*)::int n FROM quotes WHERE applicant->>'fullName'='Anon Visitor'`)).rows[0].n).toBe(0); // not persisted
  });
});
