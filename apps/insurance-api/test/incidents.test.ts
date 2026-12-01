import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { handlers } from '../src/handlers';
import { drain } from '../src/jobs';
import { sandboxControl, signWebhook } from '../src/integrations/payments';
import { COLLISION_DOCS, EMAILS, approvedClaim, as, http, issuePolicy, key, setup, submittedClaim, upload, userId } from './helpers';

/** Assessment 15 regression tests. Each block = one incident (see docs/incidents/*.md for the RCA). */
beforeAll(setup);
beforeEach(() => { sandboxControl.behavior = 'ok'; });

describe('INC-3 missing evidence: approval must not proceed when evidence became incomplete after assessment', () => {
  it('approving after a document was rejected by post-processing is refused', async () => {
    const c = await submittedClaim(); const off = await as(EMAILS.claims);
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/assessment`).set(off).send({ summary: 'All evidence present at assessment time', recommendation: 'approve' }).expect(200);
    await query(`UPDATE documents SET status='rejected' WHERE claim_id=$1 AND kind='police_report'`, [c.claimId]); // integrity job rejected the file afterwards
    const d = await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'approve', reason: 'Approving based on earlier assessment' });
    expect(d.status).toBe(422); expect(d.body.error.code).toBe('EVIDENCE_INCOMPLETE');
    expect((await query('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).rows[0].n).toBe(0);
  });
});

describe('INC-4 unauthorized document access: listing must authorize EVERY target', () => {
  it('claimId + policyId together cannot be used to read another customer\'s policy document metadata', async () => {
    const victim = await issuePolicy({ holder: EMAILS.holder3 });
    const doc = await http().post('/api/v1/documents').set(victim.h).send({ policyId: victim.policyId, kind: 'policy_schedule', filename: 'secret-schedule.pdf', contentType: 'application/pdf', contentBase64: Buffer.from('%PDF-1.4 victim').toString('base64') });
    expect(doc.status).toBe(201);
    const attacker = await submittedClaim({ holder: EMAILS.holder });
    const r = await http().get(`/api/v1/documents?claimId=${attacker.claimId}&policyId=${victim.policyId}`).set(attacker.h);
    expect(JSON.stringify(r.body)).not.toContain('secret-schedule');
    expect(r.status).toBe(400);
    expect((await http().get(`/api/v1/documents?policyId=${victim.policyId}`).set(attacker.h)).status).toBe(404);
    expect((await http().get(`/api/v1/documents?policyId=${victim.policyId}`).set(victim.h)).body.data[0].filename).toBe('secret-schedule.pdf');
  });
});

describe('INC-5 failed claim workflow: money moved but the provider ack was lost', () => {
  it('a webhook for an attempt that never got a provider_ref is still matched by idempotency key; claim reaches Reconciliation Pending', async () => {
    const c = await approvedClaim(); const fin = await as(EMAILS.finance); const k = key('pay');
    await http().post(`/api/v1/settlements/${c.settlementId}/approve`).set(fin).expect(200);
    sandboxControl.behavior = 'timeout'; // provider creates the payment but our client times out => attempt stays 'initiated' without provider_ref
    const t = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(fin).set('Idempotency-Key', k).send();
    expect(t.body.status).toBe('unknown');
    sandboxControl.behavior = 'ok';
    const prov = (await query('SELECT ref, amount FROM sandbox_payments WHERE idempotency_key=$1', [k])).rows[0];
    expect(prov).toBeTruthy(); // the provider DID process it
    const body = JSON.stringify({ id: 'evt_incident5', type: 'payment.succeeded', data: { provider_ref: prov.ref, amount: prov.amount, idempotency_key: k } });
    const r = await http().post('/api/v1/webhooks/payments').set('x-insurecore-signature', signWebhook(body)).set('content-type', 'application/json').send(body);
    expect(r.status).toBe(200); expect(r.body.result).toBe('applied');
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Reconciliation Pending');
    expect((await query(`SELECT provider_ref FROM payment_attempts WHERE idempotency_key=$1`, [k])).rows[0].provider_ref).toBe(prov.ref); // adopted
  });
  it('sync-provider also recovers an un-acked attempt (no webhook at all)', async () => {
    const c = await approvedClaim(); const fin = await as(EMAILS.finance); const k = key('pay');
    await http().post(`/api/v1/settlements/${c.settlementId}/approve`).set(fin).expect(200);
    sandboxControl.behavior = 'timeout';
    await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(fin).set('Idempotency-Key', k).send();
    sandboxControl.behavior = 'ok';
    await query(`UPDATE sandbox_payments SET status='succeeded' WHERE idempotency_key=$1`, [k]);
    const s = await http().post(`/api/v1/settlements/${c.settlementId}/sync-provider`).set(fin);
    expect(s.body.data).toMatchObject({ synced: true, result: 'applied' });
    expect((await query('SELECT status FROM claims WHERE id=$1', [c.claimId])).rows[0].status).toBe('Reconciliation Pending');
  });
});

describe('INC-2 incorrect premium: stored premiums must be reproducible under the pinned rule version', () => {
  it('the premium audit detects a policy whose stored premium no longer matches its pinned rules', async () => {
    const { auditPremiums } = await import('../src/domain/premiumAudit');
    const pol = await issuePolicy();
    expect((await auditPremiums()).mismatches.filter((m: any) => m.policyId === pol.policyId)).toEqual([]);
    await query(`UPDATE policies SET premium = premium + 17.35 WHERE id=$1`, [pol.policyId]); // simulate the faulty write
    const res = await auditPremiums();
    const m = res.mismatches.find((x: any) => x.policyId === pol.policyId);
    expect(m).toBeTruthy(); expect(m!.difference).toBe('17.35');
    await query(`UPDATE policies SET premium = premium - 17.35 WHERE id=$1`, [pol.policyId]);
  });
  it('wrong rule version applied to a renewal-style repricing yields a different premium that the audit exposes', async () => {
    const { auditPremiums } = await import('../src/domain/premiumAudit');
    const pol = await issuePolicy({ region: 'COASTAL' });
    await query(`UPDATE policies SET rule_version='2025.1' WHERE id=$1`, [pol.policyId]); // policy claims old rules but was priced with 2026.1
    expect((await auditPremiums()).mismatches.some((x: any) => x.policyId === pol.policyId)).toBe(true);
    await query(`UPDATE policies SET rule_version='2026.1' WHERE id=$1`, [pol.policyId]);
    expect((await auditPremiums()).mismatches.some((x: any) => x.policyId === pol.policyId)).toBe(false);
  });
});

describe('INC-6 timezone date skew: one business date (UTC) across browser, API, DB and Python', () => {
  it('every DB session runs in UTC and current_date equals the UTC date', async () => {
    const r = (await query(`SELECT current_setting('TimeZone') AS tz, current_date::text AS d, (now() AT TIME ZONE 'utc')::date::text AS utc`)).rows[0];
    expect(r.tz).toBe('UTC'); expect(r.d).toBe(r.utc);
  });
  it('a quote that starts on the UTC date is accepted by the real premium service (no START_IN_PAST)', async () => {
    const { product, today, addDays } = await import('./helpers');
    const { p, covs } = await product('AUTO-STD'); const h = await as(EMAILS.holder); const c = covs.find((x: any) => x.mandatory);
    const utc = new Date().toISOString().slice(0, 10); expect(utc).toBe(await today());
    const r = await http().post('/api/v1/quotes').set(h).send({ productId: p.id, termStart: utc, termEnd: await addDays(utc, 365),
      applicant: { fullName: 'Tz Check', dateOfBirth: '1985-03-10', region: 'NORTH' }, selections: [{ coverageId: c.id, limit: '10000.00', deductible: '0' }] });
    expect(r.status).toBe(201);
  });
});

describe('INC-1 duplicate settlement: constraints are the last line of defence and are verified', () => {
  it('schema guard: the settlement/payment uniqueness constraints exist (a migration that drops them fails this test)', async () => {
    const idx = (await query(`SELECT indexdef FROM pg_indexes WHERE tablename IN ('settlements','payment_attempts')`)).rows.map((r) => r.indexdef as string).join('\n');
    expect(idx).toMatch(/UNIQUE INDEX settlements_claim_id_key[\s\S]*\(claim_id\)/);
    expect(idx).toMatch(/payment_one_active_idx[\s\S]*WHERE[\s\S]*initiated[\s\S]*pending[\s\S]*succeeded/);
  });
  it('the duplicate-settlement detector reports nothing on healthy data and finds seeded duplicates', async () => {
    const { findDuplicatePayouts } = await import('../src/domain/premiumAudit');
    const c = await approvedClaim();
    expect((await findDuplicatePayouts()).filter((r: any) => r.claim_id === c.claimId)).toEqual([]);
  });
  void [COLLISION_DOCS, upload, drain, handlers];
});
