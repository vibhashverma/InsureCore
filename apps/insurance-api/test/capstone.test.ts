import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { paymentProvider, sandboxControl, signWebhook } from '../src/integrations/payments';
import { EMAILS, approvedClaim, as, http, key, setup } from './helpers';

/** CAPSTONE: a claim must not be approved or paid twice. */
beforeAll(setup);
beforeEach(() => { sandboxControl.behavior = 'ok'; });

const count = async (sql: string, p: unknown[]) => (await query(sql, p)).rows[0].n as number;

async function readyToPay() {
  const c = await approvedClaim(); const fin = await as(EMAILS.finance);
  await http().post(`/api/v1/settlements/${c.settlementId}/approve`).set(fin).expect(200);
  return { ...c, fin };
}

describe('capstone: no double approval', () => {
  async function assessed() {
    const { submittedClaim, userId } = await import('./helpers');
    const c = await submittedClaim(); const off = await as(EMAILS.claims);
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/assessment`).set(off).send({ summary: 'Evidence consistent with the report', recommendation: 'approve' }).expect(200);
    return { ...c, off };
  }

  it('two concurrent approval requests (different keys) -> exactly one approval, one settlement, one Approved event', async () => {
    const c = await assessed();
    const send = () => http().post(`/api/v1/claims/${c.claimId}/decision`).set(c.off).set('Idempotency-Key', key()).send({ decision: 'approve', reason: 'Covered loss, evidence verified' });
    const rs = await Promise.all([send(), send(), send(), send()]);
    expect(rs.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    expect(await count('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).toBe(1);
    expect(await count(`SELECT count(*)::int n FROM claim_events WHERE claim_id=$1 AND to_state='Approved'`, [c.claimId])).toBe(1);
    expect(await count(`SELECT count(*)::int n FROM audit_logs WHERE entity_id=$1 AND action='claim.approved'`, [c.claimId])).toBe(1);
  });

  it('concurrent approve vs reject -> one wins, the other gets 409 CLAIM_ALREADY_DECIDED; state is consistent', async () => {
    const c = await assessed();
    const [a, r] = await Promise.all([
      http().post(`/api/v1/claims/${c.claimId}/decision`).set(c.off).send({ decision: 'approve', reason: 'approve this claim now' }),
      http().post(`/api/v1/claims/${c.claimId}/decision`).set(c.off).send({ decision: 'reject', reason: 'reject this claim now' }),
    ]);
    expect([a.status, r.status].sort()).toEqual([201, 409]);
    const cl = (await query('SELECT status, decision FROM claims WHERE id=$1', [c.claimId])).rows[0];
    if (cl.decision === 'approved') expect(await count('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).toBe(1);
    else expect(await count('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).toBe(0);
  });

  it('repeating an approval later is a no-op replay; flipping it afterwards is refused', async () => {
    const c = await approvedClaim();
    const again = await http().post(`/api/v1/claims/${c.claimId}/decision`).set(c.off).send({ decision: 'approve', reason: 'approve again please' });
    expect(again.status).toBe(200); expect(again.body.replayed).toBe(true);
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(c.off).send({ decision: 'reject', reason: 'changed my mind' })).status).toBe(409);
    expect(await count('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).toBe(1);
  });

  it('database invariant: a second settlement row for the same claim is impossible', async () => {
    const c = await approvedClaim();
    await expect(query('INSERT INTO settlements(claim_id, amount) VALUES ($1, 1.00)', [c.claimId])).rejects.toThrow(/unique|duplicate/i);
  });
});

describe('capstone: no double payment', () => {
  it('duplicate payout request with the SAME Idempotency-Key (sequential + concurrent) -> one attempt, one provider payment', async () => {
    const c = await readyToPay(); const k = key('pay');
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send()));
    expect(rs.every((r) => [200, 202].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect((await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send()).status).toBeLessThan(300);
    expect(await count('SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1', [c.settlementId])).toBe(1);
    expect(await count(`SELECT count(*)::int n FROM sandbox_payments WHERE amount=$1 AND status='pending' AND ref IN (SELECT provider_ref FROM payment_attempts WHERE settlement_id=$2)`, [c.amount, c.settlementId])).toBe(1);
  });

  it('concurrent payout requests with DIFFERENT keys -> one in flight, others 409 PAYMENT_IN_PROGRESS', async () => {
    const c = await readyToPay();
    const rs = await Promise.all([1, 2, 3, 4].map(() => http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key('pay')).send()));
    expect(rs.filter((r) => r.status === 202).length).toBe(1);
    expect(rs.filter((r) => r.status === 409).every((r) => r.body.error.code === 'PAYMENT_IN_PROGRESS')).toBe(true);
    expect(await count(`SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1 AND status IN ('initiated','pending','succeeded')`, [c.settlementId])).toBe(1);
  });

  it('database invariant: two active payment attempts for one settlement are impossible', async () => {
    const c = await readyToPay();
    await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key()).send().expect(202);
    await expect(query(`INSERT INTO payment_attempts(settlement_id, attempt_no, idempotency_key, amount, status) VALUES ($1, 99, $2, 1.00, 'pending')`, [c.settlementId, key()])).rejects.toThrow(/unique|duplicate/i);
  });

  it('retry after provider TIMEOUT with the same key is safe: outcome unknown -> no second payment, claim not closed', async () => {
    const c = await readyToPay(); const k = key('pay');
    sandboxControl.behavior = 'timeout';
    const t = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send();
    expect(t.status).toBe(202); expect(t.body.status).toBe('unknown'); expect(t.body.data.status).toBe('initiated');
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Payment Pending');
    sandboxControl.behavior = 'ok';
    const retry = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send();
    expect(retry.status).toBe(202); expect(retry.body.data.status).toBe('pending'); expect(retry.body.data.provider_ref).toMatch(/^sbx_/);
    expect(await count('SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1', [c.settlementId])).toBe(1);
  });

  it('process restart mid-payment: intent is durable; a fresh request with the same key resumes, and a lost webhook is recoverable via sync-provider', async () => {
    const c = await readyToPay(); const k = key('pay');
    sandboxControl.behavior = 'error'; // provider down right after we persisted intent == process died before calling provider
    const t = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send();
    expect(t.body.status).toBe('unknown');
    sandboxControl.behavior = 'ok';
    const resumed = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k).send();
    const ref = resumed.body.data.provider_ref; expect(ref).toBeTruthy();
    await paymentProvider.setStatus(ref, 'succeeded'); // provider settled but the webhook was LOST
    const sync = await http().post(`/api/v1/settlements/${c.settlementId}/sync-provider`).set(c.fin);
    expect(sync.body.data).toMatchObject({ synced: true, result: 'applied' });
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Reconciliation Pending');
    expect((await http().post(`/api/v1/settlements/${c.settlementId}/sync-provider`).set(c.fin)).body.data.synced).toBe(false); // nothing left to sync
  });

  it('duplicate payment callback (same event twice, and a re-keyed redelivery) -> paid exactly once', async () => {
    const c = await readyToPay();
    const pay = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key()).send();
    const ref = pay.body.data.provider_ref;
    const dl = await http().post(`/api/v1/sandbox/payments/${ref}/deliver`).set(c.fin).send({ outcome: 'succeeded', duplicate: true });
    expect(dl.body.data.results.map((r: any) => r.result)).toEqual(['applied', 'duplicate_ignored']);
    const body = JSON.stringify({ id: 'evt_redelivery_with_new_id', type: 'payment.succeeded', data: { provider_ref: ref, amount: c.amount } });
    const redo = await http().post('/api/v1/webhooks/payments').set('x-insurecore-signature', signWebhook(body)).set('content-type', 'application/json').send(body);
    expect(redo.status).toBe(200); expect(redo.body.result).toBe('already_applied');
    expect(await count(`SELECT count(*)::int n FROM claim_events WHERE claim_id=$1 AND to_state='Paid'`, [c.claimId])).toBe(1);
    expect(await count(`SELECT count(*)::int n FROM audit_logs WHERE entity_id=$1 AND action='payment.succeeded'`, [c.settlementId])).toBe(1);
    expect(await count(`SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1 AND status='succeeded'`, [c.settlementId])).toBe(1);
    // and a new payout request after payment is a replay, not a second payment
    const late = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key()).send();
    expect(late.status).toBe(200); expect(late.body.replayed).toBe(true);
    expect(await count('SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1', [c.settlementId])).toBe(1);
  });

  it('failed settlement: a declined payment does NOT close the claim; a retry with a new key succeeds; the old key is not reusable', async () => {
    const c = await readyToPay(); const k1 = key('pay');
    sandboxControl.behavior = 'decline';
    const d = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k1).send();
    expect(d.status).toBe(402);
    const cl = (await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0];
    expect(cl.status).toBe('Payment Failed'); expect(cl.status).not.toBe('Closed');
    expect((await query('SELECT status FROM settlements WHERE id=$1', [c.settlementId])).rows[0].status).toBe('failed');
    sandboxControl.behavior = 'ok';
    expect((await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', k1).send()).body.error.code).toBe('IDEMPOTENCY_KEY_USED');
    const ok = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key('pay')).send();
    expect(ok.status).toBe(202);
    await http().post(`/api/v1/sandbox/payments/${ok.body.data.provider_ref}/deliver`).set(c.fin).send({ outcome: 'succeeded' }).expect(200);
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Reconciliation Pending');
    expect(await count(`SELECT count(*)::int n FROM payment_attempts WHERE settlement_id=$1 AND status='succeeded'`, [c.settlementId])).toBe(1);
  });

  it('provider-reported failure webhook -> Payment Failed; a late "succeeded" for the failed attempt is flagged as an anomaly, never applied silently', async () => {
    const c = await readyToPay();
    const pay = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key()).send();
    const ref = pay.body.data.provider_ref;
    await http().post(`/api/v1/sandbox/payments/${ref}/deliver`).set(c.fin).send({ outcome: 'failed' }).expect(200);
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Payment Failed');
    const body = JSON.stringify({ id: 'evt_late_success', type: 'payment.succeeded', data: { provider_ref: ref, amount: c.amount } });
    const late = await http().post('/api/v1/webhooks/payments').set('x-insurecore-signature', signWebhook(body)).set('content-type', 'application/json').send(body);
    expect(late.body.result).toBe('anomaly_success_after_failure');
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Payment Failed');
    expect(await count(`SELECT count(*)::int n FROM audit_logs WHERE entity_id=$1 AND action='payment.anomaly'`, [c.settlementId])).toBe(1);
  });

  it('reconciliation refuses when provider state or amount disagrees with our records', async () => {
    const c = await readyToPay();
    const pay = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(c.fin).set('Idempotency-Key', key()).send();
    await http().post(`/api/v1/sandbox/payments/${pay.body.data.provider_ref}/deliver`).set(c.fin).send({ outcome: 'succeeded' }).expect(200);
    await query(`UPDATE sandbox_payments SET amount = amount + 1 WHERE ref=$1`, [pay.body.data.provider_ref]); // provider says a different amount
    const r = await http().post(`/api/v1/settlements/${c.settlementId}/reconcile`).set(c.fin);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('RECONCILIATION_MISMATCH');
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Reconciliation Pending');
  });
});
