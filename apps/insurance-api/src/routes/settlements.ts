import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { config } from '../config';
import { query, tx } from '../db';
import { AppError, conflict, notFound } from '../errors';
import { log } from '../logger';
import { pageQuery, paged, route, validate, type Ctx } from '../http';
import { paymentProvider, sandboxControl, signWebhook, verifyWebhook } from '../integrations/payments';
import { notify } from '../notifications';
import { transition } from '../claims/stateMachine';

export const router = Router();

function visibleSettlements(u: { id: string; role: string }, start = 1) {
  if (u.role === 'policyholder') return { sql: `c.claimant_id = $${start}`, params: [u.id] };
  if (u.role === 'finance_officer' || u.role === 'administrator') return { sql: 'TRUE', params: [] as unknown[] };
  return { sql: 'FALSE', params: [] as unknown[] };
}
async function loadSettlement(req: any, id: string) {
  const p = visibleSettlements(req.ctx.user, 2);
  const { rows } = await query(`SELECT s.*, c.number AS claim_number, c.claimant_id FROM settlements s JOIN claims c ON c.id=s.claim_id WHERE s.id=$1 AND ${p.sql}`, [id, ...p.params]);
  if (!rows[0]) throw notFound('Settlement');
  return rows[0];
}

route(router, { method: 'get', path: '/settlements', tag: 'Settlement', summary: 'List settlements (finance: all; policyholder: own)', perm: 'settlement:read', query: pageQuery.extend({ status: z.string().optional() }) },
  async (req, res) => {
    const q = req.parsedQuery; const p = visibleSettlements(req.ctx.user!, 1);
    const params: unknown[] = [...p.params]; let where = p.sql;
    if (q.status) { params.push(q.status); where += ` AND s.status=$${params.length}`; }
    const total = (await query(`SELECT count(*)::int n FROM settlements s JOIN claims c ON c.id=s.claim_id WHERE ${where}`, params)).rows[0].n;
    const { rows } = await query(`SELECT s.*, c.number AS claim_number FROM settlements s JOIN claims c ON c.id=s.claim_id WHERE ${where} ORDER BY s.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
    res.json(paged(rows, total, q));
  });

route(router, { method: 'get', path: '/settlements/:id', tag: 'Settlement', summary: 'Settlement with payment attempts', perm: 'settlement:read' },
  async (req) => {
    const s = await loadSettlement(req, req.params.id);
    const att = (await query('SELECT id, attempt_no, status, provider_ref, amount, error, created_at, updated_at FROM payment_attempts WHERE settlement_id=$1 ORDER BY attempt_no', [s.id])).rows;
    return { ...s, attempts: att };
  });

route(router, { method: 'post', path: '/settlements/:id/approve', tag: 'Settlement', summary: 'Finance approves the settlement amount (idempotent)', perm: 'settlement:manage', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const s0 = await loadSettlement(req, req.params.id);
    const s = (await c.query('SELECT * FROM settlements WHERE id=$1 FOR UPDATE', [s0.id])).rows[0];
    if (s.status !== 'pending') {
      if (['approved', 'payment_pending', 'paid', 'reconciled'].includes(s.status)) return s; // idempotent
      throw conflict('INVALID_SETTLEMENT_STATE', `Settlement is ${s.status}`);
    }
    await transition(c, req.ctx, s.claim_id, 'Settlement Approved', { reason: 'Finance approved settlement', idempotencyKey: req.header('idempotency-key') });
    const up = (await c.query(`UPDATE settlements SET status='approved', approved_by=$2 WHERE id=$1 RETURNING *`, [s.id, req.ctx.user!.id])).rows[0];
    await audit(c, req.ctx, 'settlement.approve', 'settlement', s.id, { amount: s.amount });
    return up;
  }));

async function callProvider(key: string, amount: string) {
  let last: any;
  for (let i = 0; i < 3; i++) { // retry is safe: same idempotency key => provider returns the same payment
    try {
      return await Promise.race([
        paymentProvider.createPayment({ idempotencyKey: key, amount }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('provider timeout')), config.providerTimeoutMs)),
      ]);
    } catch (e: any) { if (e.declined) throw e; last = e; await new Promise((r) => setTimeout(r, 100 * 2 ** i)); }
  }
  throw last;
}

route(router, { method: 'post', path: '/settlements/:id/pay', tag: 'Settlement', summary: 'Initiate the (SANDBOX) payout. Requires Idempotency-Key. Never creates a second payment for a settlement.', perm: 'settlement:manage', idempotencyKey: 'required' },
  async (req, res) => {
    const key = req.header('idempotency-key')!.slice(0, 100);
    const s0 = await loadSettlement(req, req.params.id);
    // ---- phase 1 (tx): decide + persist intent. Never call the provider while holding row locks. ----
    const p1 = await tx(async (c) => {
      const s = (await c.query('SELECT * FROM settlements WHERE id=$1 FOR UPDATE', [s0.id])).rows[0];
      const claim = (await c.query('SELECT * FROM claims WHERE id=$1 FOR UPDATE', [s.claim_id])).rows[0];
      const mine = (await c.query('SELECT * FROM payment_attempts WHERE idempotency_key=$1', [key])).rows[0];
      if (mine) {
        if (mine.settlement_id !== s.id) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was used for a different settlement');
        if (mine.status === 'failed') throw conflict('IDEMPOTENCY_KEY_USED', 'That key belongs to a failed attempt; retry with a new Idempotency-Key');
        return { attempt: mine, settlement: s, replayed: true };
      }
      if (['paid', 'reconciled'].includes(s.status)) return { attempt: (await c.query(`SELECT * FROM payment_attempts WHERE settlement_id=$1 AND status='succeeded'`, [s.id])).rows[0], settlement: s, replayed: true };
      if (s.status === 'payment_pending') throw conflict('PAYMENT_IN_PROGRESS', 'A payment for this settlement is already in progress');
      if (!['approved', 'failed'].includes(s.status)) throw conflict('INVALID_SETTLEMENT_STATE', `Settlement must be approved before payment (current: ${s.status})`);
      const n = (await c.query('SELECT COALESCE(max(attempt_no),0)+1 n FROM payment_attempts WHERE settlement_id=$1', [s.id])).rows[0].n;
      const attempt = (await c.query(`INSERT INTO payment_attempts(settlement_id, attempt_no, idempotency_key, amount, status, requested_by) VALUES ($1,$2,$3,$4,'initiated',$5) RETURNING *`,
        [s.id, n, key, s.amount, req.ctx.user!.id])).rows[0];
      await c.query(`UPDATE settlements SET status='payment_pending' WHERE id=$1`, [s.id]);
      await transition(c, req.ctx, claim.id, 'Payment Pending', { reason: `Payout attempt #${n}`, system: true });
      await audit(c, req.ctx, 'payment.initiate', 'settlement', s.id, { attempt: n, amount: s.amount });
      return { attempt, settlement: s, replayed: false };
    });
    let attempt = p1.attempt;
    if (attempt.status !== 'initiated') return res.status(200).json({ data: attempt, replayed: true });

    // ---- phase 2: provider call (outside any transaction) ----
    try {
      const r = await callProvider(attempt.idempotency_key, attempt.amount);
      attempt = (await query(`UPDATE payment_attempts SET status='pending', provider_ref=$2, updated_at=now() WHERE id=$1 AND status='initiated' RETURNING *`, [attempt.id, r.providerRef])).rows[0] ?? attempt;
      return res.status(202).json({ data: attempt, message: 'Payment submitted; final status arrives via signed webhook' });
    } catch (e: any) {
      if (e.declined) {
        await tx(async (c) => {
          await c.query(`UPDATE payment_attempts SET status='failed', error=$2, updated_at=now() WHERE id=$1`, [attempt.id, e.message]);
          await c.query(`UPDATE settlements SET status='failed' WHERE id=$1`, [attempt.settlement_id]);
          await transition(c, req.ctx, p1.settlement.claim_id, 'Payment Failed', { system: true, reason: e.message });
          await audit(c, req.ctx, 'payment.declined', 'settlement', attempt.settlement_id, { error: e.message });
        });
        throw new AppError(402, 'PAYMENT_DECLINED', 'The payment provider declined the payout; a new attempt can be made with a new Idempotency-Key');
      }
      // timeout / outage: outcome UNKNOWN. Do NOT mark failed and do NOT create another attempt.
      log.warn('provider outcome unknown', { attemptId: attempt.id, err: e.message, requestId: req.ctx.requestId });
      return res.status(202).json({ data: attempt, status: 'unknown', message: 'Provider did not answer. Retry with the SAME Idempotency-Key; it is safe.' });
    }
  });

// ---------- provider webhook ----------
const eventSchema = z.object({ id: z.string().min(3).max(100), type: z.enum(['payment.succeeded', 'payment.failed']), data: z.object({ provider_ref: z.string().min(3).max(100), amount: z.string(), idempotency_key: z.string().max(100).optional() }) });

export async function processPaymentEvent(event: z.infer<typeof eventSchema>, ctx: Ctx, provider = paymentProvider.name) {
  return tx(async (c) => {
    const ins = await c.query(`INSERT INTO webhook_events(provider, event_id, event_type, payload) VALUES ($1,$2,$3,$4) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [provider, event.id, event.type, JSON.stringify(event)]);
    if (!ins.rows[0]) return { result: 'duplicate_ignored' };
    // INC-5: match by provider_ref, or by OUR idempotency key when the creation ack was lost (attempt has no provider_ref yet)
    const idemKey = event.data.idempotency_key ?? null;
    const pre = (await c.query('SELECT settlement_id FROM payment_attempts WHERE provider_ref=$1 OR ($2::text IS NOT NULL AND idempotency_key=$2)', [event.data.provider_ref, idemKey])).rows[0];
    if (!pre) { await c.query('UPDATE webhook_events SET processed_at=now() WHERE id=$1', [ins.rows[0].id]); log.warn('webhook for unknown provider_ref', { ref: event.data.provider_ref }); return { result: 'unknown_reference' }; }
    // lock order: settlement -> claim -> attempt (same as /pay) so the two paths cannot deadlock
    const s = (await c.query('SELECT * FROM settlements WHERE id=$1 FOR UPDATE', [pre.settlement_id])).rows[0];
    const claim = (await c.query('SELECT * FROM claims WHERE id=$1 FOR UPDATE', [s.claim_id])).rows[0];
    let a = (await c.query('SELECT * FROM payment_attempts WHERE settlement_id=$1 AND (provider_ref=$2 OR ($3::text IS NOT NULL AND idempotency_key=$3)) FOR UPDATE', [s.id, event.data.provider_ref, idemKey])).rows[0];
    if (!a.provider_ref) a = (await c.query('UPDATE payment_attempts SET provider_ref=$2, updated_at=now() WHERE id=$1 RETURNING *', [a.id, event.data.provider_ref])).rows[0]; // adopt the provider reference
    let result = 'applied';
    if (event.type === 'payment.succeeded') {
      if (a.status === 'succeeded') result = 'already_applied';
      else if (a.status === 'failed') { result = 'anomaly_success_after_failure'; await audit(c, ctx, 'payment.anomaly', 'settlement', s.id, { event: event.id, note: 'success event for attempt already failed; manual review' }); }
      else {
        if (event.data.amount !== a.amount) throw new AppError(409, 'AMOUNT_MISMATCH', 'Webhook amount does not match the payment attempt');
        await c.query(`UPDATE payment_attempts SET status='succeeded', updated_at=now() WHERE id=$1`, [a.id]);
        await c.query(`UPDATE settlements SET status='paid', paid_at=now() WHERE id=$1`, [s.id]);
        await transition(c, ctx, claim.id, 'Paid', { system: true, reason: `Provider ${event.data.provider_ref} succeeded`, idempotencyKey: `evt-${event.id}-paid` });
        await transition(c, ctx, claim.id, 'Reconciliation Pending', { system: true, reason: 'Awaiting finance reconciliation', idempotencyKey: `evt-${event.id}-rec` });
        await audit(c, ctx, 'payment.succeeded', 'settlement', s.id, { event: event.id, amount: a.amount });
        await notify(c, claim.claimant_id, `Payment sent for ${claim.number}`, `Amount ${a.amount}.`);
      }
    } else {
      if (['succeeded', 'failed'].includes(a.status)) result = 'ignored_terminal';
      else {
        await c.query(`UPDATE payment_attempts SET status='failed', error='provider reported failure', updated_at=now() WHERE id=$1`, [a.id]);
        await c.query(`UPDATE settlements SET status='failed' WHERE id=$1`, [s.id]);
        await transition(c, ctx, claim.id, 'Payment Failed', { system: true, reason: 'Provider reported failure', idempotencyKey: `evt-${event.id}-fail` });
        await audit(c, ctx, 'payment.failed', 'settlement', s.id, { event: event.id });
      }
    }
    await c.query('UPDATE webhook_events SET processed_at=now() WHERE id=$1', [ins.rows[0].id]);
    return { result };
  });
}

route(router, { method: 'post', path: '/webhooks/payments', tag: 'Webhooks', summary: 'Payment provider callback. HMAC-SHA256 signature header "x-insurecore-signature: t=<unix>,v1=<hex>" over "<t>.<rawBody>" (5 min tolerance). Duplicate event ids are acknowledged and ignored.', auth: 'none' },
  async (req, res) => {
    const raw: string = (req as any).rawBody ?? '';
    if (!verifyWebhook(raw, req.header('x-insurecore-signature'))) throw new AppError(401, 'INVALID_SIGNATURE', 'Webhook signature invalid or expired');
    const event = validate(eventSchema, req.body);
    const out = await processPaymentEvent(event, req.ctx);
    res.status(200).json({ received: true, ...out });
  });

route(router, { method: 'post', path: '/settlements/:id/reconcile', tag: 'Settlement', summary: 'Reconcile a paid settlement against provider state and close the claim', perm: 'settlement:manage', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const s0 = await loadSettlement(req, req.params.id);
    const s = (await c.query('SELECT * FROM settlements WHERE id=$1 FOR UPDATE', [s0.id])).rows[0];
    if (s.status === 'reconciled') return s;
    if (s.status !== 'paid') throw conflict('INVALID_SETTLEMENT_STATE', `Only paid settlements can be reconciled (current: ${s.status})`);
    const a = (await c.query(`SELECT * FROM payment_attempts WHERE settlement_id=$1 AND status='succeeded'`, [s.id])).rows[0];
    const remote = a?.provider_ref ? await paymentProvider.getPayment(a.provider_ref) : null;
    if (!remote || remote.status !== 'succeeded' || remote.amount !== s.amount)
      throw conflict('RECONCILIATION_MISMATCH', 'Provider state does not match our records', { ours: { status: a?.status, amount: s.amount }, provider: remote });
    await transition(c, req.ctx, s.claim_id, 'Closed', { reason: 'Reconciled with provider', idempotencyKey: req.header('idempotency-key') });
    const up = (await c.query(`UPDATE settlements SET status='reconciled', reconciled_at=now() WHERE id=$1 RETURNING *`, [s.id])).rows[0];
    await audit(c, req.ctx, 'settlement.reconcile', 'settlement', s.id, { provider: remote });
    return up;
  }));

route(router, { method: 'post', path: '/settlements/:id/sync-provider', tag: 'Settlement', summary: 'Recovery path: pull provider state for a pending attempt (lost webhook) and apply it idempotently', perm: 'settlement:manage' },
  async (req) => {
    const s = await loadSettlement(req, req.params.id);
    const a = (await query(`SELECT * FROM payment_attempts WHERE settlement_id=$1 AND status IN ('initiated','pending') ORDER BY attempt_no DESC LIMIT 1`, [s.id])).rows[0];
    if (!a) return { synced: false, reason: 'no in-flight attempt' };
    // an un-acked attempt has no provider_ref: ask the provider by OUR idempotency key (read-only, safe)
    const byKey = a.provider_ref ? null : await paymentProvider.getByIdempotencyKey(a.idempotency_key);
    const ref = a.provider_ref ?? byKey?.ref;
    if (!ref) return { synced: false, reason: 'provider has no record; retry /pay with the same Idempotency-Key' };
    const remote = await paymentProvider.getPayment(ref);
    if (!remote || remote.status === 'pending') return { synced: false, providerStatus: remote?.status ?? 'unknown' };
    const out = await processPaymentEvent({ id: `sync-${ref}-${remote.status}`, type: remote.status === 'succeeded' ? 'payment.succeeded' : 'payment.failed', data: { provider_ref: ref, amount: remote.amount, idempotency_key: a.idempotency_key } }, req.ctx, 'sandbox-pay-sync');
    return { synced: true, ...out };
  });

// ---------- SANDBOX controls (disabled in production) ----------
function sandboxOnly() { if (!config.sandboxEnabled) throw new AppError(404, 'NOT_FOUND', 'Not found'); }

route(router, { method: 'post', path: '/sandbox/payments/:ref/deliver', tag: 'Sandbox', summary: 'SANDBOX: make the provider settle a payment and deliver the signed webhook (optionally twice)', perm: 'settlement:manage',
  body: z.object({ outcome: z.enum(['succeeded', 'failed']), duplicate: z.boolean().default(false) }) },
  async (req) => {
    sandboxOnly();
    const remote = await paymentProvider.getPayment(req.params.ref);
    if (!remote) throw notFound('Provider payment');
    await paymentProvider.setStatus(req.params.ref, req.parsedBody.outcome);
    const idem = (await query('SELECT idempotency_key FROM sandbox_payments WHERE ref=$1', [req.params.ref])).rows[0]?.idempotency_key;
    const body = JSON.stringify({ id: `evt_${req.params.ref}_${req.parsedBody.outcome}`, type: `payment.${req.parsedBody.outcome}`, data: { provider_ref: req.params.ref, amount: remote.amount, idempotency_key: idem } });
    const results = [];
    for (let i = 0; i < (req.parsedBody.duplicate ? 2 : 1); i++) {
      if (!verifyWebhook(body, signWebhook(body))) throw new Error('self-test failed');
      results.push(await processPaymentEvent(JSON.parse(body), req.ctx));
    }
    return { delivered: results.length, results };
  });

route(router, { method: 'post', path: '/sandbox/behavior', tag: 'Sandbox', summary: 'SANDBOX: inject provider failure mode (ok|timeout|decline|error)', perm: 'settlement:manage',
  body: z.object({ behavior: z.enum(['ok', 'timeout', 'decline', 'error']) }) },
  async (req) => { sandboxOnly(); sandboxControl.behavior = req.parsedBody.behavior; return { behavior: sandboxControl.behavior }; });
