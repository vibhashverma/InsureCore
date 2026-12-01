import { beforeAll, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { COLLISION_DOCS, EMAILS, addDays, approvedClaim, as, http, issuePolicy, key, setup, submittedClaim, today, uniqueLoss, upload, userId } from './helpers';

beforeAll(setup);

const states = async (claimId: string) => (await query('SELECT to_state FROM claim_events WHERE claim_id=$1 ORDER BY id', [claimId])).rows.map((r) => r.to_state);

describe('claims workflow: happy path end-to-end', () => {
  it('quote -> policy -> claim -> evidence -> assess -> approve -> settle -> pay -> reconcile -> Closed', async () => {
    const c = await approvedClaim();
    expect(c.amount).toBe('2500.00'); // 3000 claimed - 500 deductible
    const fin = await as(EMAILS.finance);
    await http().post(`/api/v1/settlements/${c.settlementId}/approve`).set(fin).expect(200);
    const pay = await http().post(`/api/v1/settlements/${c.settlementId}/pay`).set(fin).set('Idempotency-Key', key()).send();
    expect(pay.status).toBe(202); expect(pay.body.data.provider_ref).toMatch(/^sbx_/);
    const dl = await http().post(`/api/v1/sandbox/payments/${pay.body.data.provider_ref}/deliver`).set(fin).send({ outcome: 'succeeded' });
    expect(dl.body.data.results[0].result).toBe('applied');
    expect((await http().post(`/api/v1/settlements/${c.settlementId}/reconcile`).set(fin)).body.data.status).toBe('reconciled');
    expect(await states(c.claimId)).toEqual(['Draft', 'Submitted', 'Pending Assignment', 'Assigned', 'Under Review', 'Assessment Pending', 'Assessment Complete',
      'Approved', 'Settlement Pending', 'Settlement Approved', 'Payment Pending', 'Paid', 'Reconciliation Pending', 'Closed']);
    const mine = await http().get(`/api/v1/claims/${c.claimId}`).set(c.h);
    expect(mine.body.data.status).toBe('Closed'); expect(mine.body.data.settlement.status).toBe('reconciled');
    const notes = await http().get('/api/v1/notifications').set(c.h);
    expect(notes.body.data.some((n: any) => /Payment sent/.test(n.subject))).toBe(true);
  });
});

describe('completeness, duplicates, idempotency', () => {
  it('submit with missing evidence -> Incomplete; uploading the rest auto-advances to Pending Assignment', async () => {
    const pol = await issuePolicy();
    const c = await http().post('/api/v1/claims').set(pol.h).send({ policyId: pol.policyId, coverageId: pol.coverageId, causeCode: 'COLLISION', lossDate: await today(), amountClaimed: '1000.00', description: 'Scratch on door' });
    const id = c.body.data.id;
    await upload(pol.h, id, 'police_report').expect(201);
    const s = await http().post(`/api/v1/claims/${id}/submit`).set(pol.h);
    expect(s.body.data.status).toBe('Incomplete');
    await upload(pol.h, id, 'photos').expect(201);
    expect((await http().get(`/api/v1/claims/${id}`).set(pol.h)).body.data.status).toBe('Incomplete');
    await upload(pol.h, id, 'repair_estimate').expect(201);
    const d = await http().get(`/api/v1/claims/${id}`).set(pol.h);
    expect(d.body.data.status).toBe('Pending Assignment'); expect(d.body.data.evidence.complete).toBe(true);
    // re-submit is an idempotent no-op
    expect((await http().post(`/api/v1/claims/${id}/submit`).set(pol.h)).body.data.status).toBe('Pending Assignment');
    expect((await states(id)).filter((x) => x === 'Submitted').length).toBe(1);
  });

  it('assessment is refused while evidence is missing', async () => {
    const pol = await issuePolicy(); const off = await as(EMAILS.claims);
    const c = await http().post('/api/v1/claims').set(pol.h).send({ policyId: pol.policyId, coverageId: pol.coverageId, causeCode: 'COLLISION', lossDate: await today(), amountClaimed: '1000.00', description: 'Scratch on door' });
    const id = c.body.data.id;
    for (const k of COLLISION_DOCS) await upload(pol.h, id, k).expect(201);
    await http().post(`/api/v1/claims/${id}/submit`).set(pol.h).expect(200);
    await http().post(`/api/v1/claims/${id}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    await http().post(`/api/v1/claims/${id}/start-review`).set(off).expect(200);
    await http().post(`/api/v1/claims/${id}/request-evidence`).set(off).send({ reason: 'Need a clearer photo of the damage' }).expect(200);
    expect((await http().get(`/api/v1/claims/${id}`).set(pol.h)).body.data.status).toBe('Awaiting Evidence');
    await upload(pol.h, id, 'photos', Buffer.from('%PDF-1.4 second photo').toString('base64'), 'photos2.pdf').expect(201);
    expect((await http().get(`/api/v1/claims/${id}`).set(pol.h)).body.data.status).toBe('Under Review');
    await query(`UPDATE documents SET status='rejected' WHERE claim_id=$1 AND kind='photos'`, [id]); // e.g. processing rejected the files
    const r = await http().post(`/api/v1/claims/${id}/assessment`).set(off).send({ summary: 'Trying to assess without photos', recommendation: 'approve' });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('EVIDENCE_INCOMPLETE'); expect(r.body.error.details.missing).toContain('photos');
  });

  it('duplicate claim (same policy/coverage/cause/loss date) is rejected; Idempotency-Key replays the original', async () => {
    const pol = await issuePolicy(); const k = key('claim');
    const body = { policyId: pol.policyId, coverageId: pol.coverageId, causeCode: 'COLLISION', lossDate: await today(), amountClaimed: '800.00', description: 'Dent in bumper' };
    const a = await http().post('/api/v1/claims').set(pol.h).set('Idempotency-Key', k).send(body);
    expect(a.status).toBe(201);
    const replay = await http().post('/api/v1/claims').set(pol.h).set('Idempotency-Key', k).send(body);
    expect(replay.status).toBe(200); expect(replay.body.data.id).toBe(a.body.data.id); expect(replay.body.replayed).toBe(true);
    const dup = await http().post('/api/v1/claims').set(pol.h).send(body);
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('DUPLICATE_CLAIM');
    const parallel = await Promise.all([1, 2, 3].map(async () => http().post('/api/v1/claims').set(pol.h).send({ ...body, causeCode: 'FIRE' })));
    expect(parallel.filter((r) => r.status === 201).length).toBe(1); // concurrent duplicates: exactly one wins
  });

  it('validation: future loss date, bad amount, unknown policy', async () => {
    const pol = await issuePolicy();
    const base = { policyId: pol.policyId, coverageId: pol.coverageId, causeCode: 'COLLISION', description: 'Something happened' };
    expect((await http().post('/api/v1/claims').set(pol.h).send({ ...base, lossDate: await addDays(await today(), 3), amountClaimed: '100.00' })).body.error.code).toBe('LOSS_DATE_IN_FUTURE');
    expect((await http().post('/api/v1/claims').set(pol.h).send({ ...base, lossDate: await today(), amountClaimed: '-5' })).status).toBe(400);
    expect((await http().post('/api/v1/claims').set(pol.h).send({ ...base, policyId: '00000000-0000-4000-8000-000000000000', lossDate: await today(), amountClaimed: '5.00' })).status).toBe(404);
  });
});

describe('state machine: invalid transitions are blocked', () => {
  it('cannot skip steps (decide before assessment) and cannot act on a claim that is not yours', async () => {
    const c = await submittedClaim(); const off = await as(EMAILS.claims); const off2 = await as(EMAILS.claims2);
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'approve', reason: 'skip the line' })).status).toBe(403); // not assigned
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'reject', reason: 'skip the line' })).body.error.code).toBe('INVALID_TRANSITION');
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'approve', reason: 'skip the line' })).status).toBe(422);
    expect((await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off2)).status).toBe(404); // other officer cannot even see it
    expect((await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(c.h)).status).toBe(403);  // policyholder lacks permission
    expect((await states(c.claimId)).includes('Approved')).toBe(false);
  });

  it('assign / start-review replays are idempotent (no duplicate events)', async () => {
    const c = await submittedClaim(); const off = await as(EMAILS.claims); const k = key('assign');
    const body = { officerId: await userId(EMAILS.claims) };
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).set('Idempotency-Key', k).send(body).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).set('Idempotency-Key', k).send(body).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
    expect((await states(c.claimId)).filter((s) => s === 'Assigned').length).toBe(1);
    expect((await states(c.claimId)).filter((s) => s === 'Under Review').length).toBe(1);
  });

  it('claim_events and audit_logs are append-only at the database level', async () => {
    await expect(query(`UPDATE claim_events SET reason='tamper'`)).rejects.toThrow(/append-only/);
    await expect(query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
  });
});

describe('eligibility: effective dates, coverage limits, exclusions', () => {
  async function claimOn(pol: Awaited<ReturnType<typeof issuePolicy>>, o: { loss: string; amount?: string; cause?: string }) {
    const c = await http().post('/api/v1/claims').set(pol.h).send({ policyId: pol.policyId, coverageId: pol.coverageId, causeCode: o.cause ?? 'COLLISION', lossDate: o.loss, amountClaimed: o.amount ?? '3000.00', description: 'Synthetic loss' });
    expect(c.status).toBe(201);
    for (const k of [...COLLISION_DOCS, 'incident_report']) await upload(pol.h, c.body.data.id, k).expect(201);
    const s = await http().post(`/api/v1/claims/${c.body.data.id}/submit`).set(pol.h).expect(200);
    return { id: c.body.data.id as string, eligibility: s.body.data.eligibility };
  }

  it('policy expiry boundary: coverage window is [effective, expiration) — loss ON the expiration date is NOT covered', async () => {
    const pol = await issuePolicy();
    await query(`UPDATE policies SET effective_date = current_date - 30, expiration_date = current_date WHERE id=$1`, [pol.policyId]);
    const lastDay = await claimOn(pol, { loss: await addDays(await today(), -1) });
    expect(lastDay.eligibility.eligible).toBe(true);
    const onExpiry = await claimOn(pol, { loss: await today(), cause: 'FIRE' });
    expect(onExpiry.eligibility.eligible).toBe(false); expect(onExpiry.eligibility.reasons).toContain('LOSS_AFTER_EXPIRATION');
  });

  it('loss before the effective date is not eligible; effective date itself is', async () => {
    const pol = await issuePolicy({ start: await today() });
    await query(`UPDATE policies SET effective_date = current_date - 5, expiration_date = current_date + 360 WHERE id=$1`, [pol.policyId]);
    expect((await claimOn(pol, { loss: await addDays(await today(), -6) })).eligibility.reasons).toContain('LOSS_BEFORE_EFFECTIVE_DATE');
    expect((await claimOn(pol, { loss: await addDays(await today(), -5), cause: 'FIRE' })).eligibility.eligible).toBe(true);
  });

  it('coverage boundary: payout is capped at the coverage limit; deductible applied', async () => {
    const pol = await issuePolicy({ limit: '5000.00', deductible: '500.00' });
    const r = await claimOn(pol, { loss: await today(), amount: '9000.00' });
    expect(r.eligibility.payable).toBe('5000.00'); expect(r.eligibility.capped_by_limit).toBe(true);
    const pol2 = await issuePolicy({ limit: '5000.00', deductible: '500.00' });
    expect((await claimOn(pol2, { loss: await today(), amount: '5500.00' })).eligibility.payable).toBe('5000.00'); // exactly at the limit
    const pol3 = await issuePolicy({ limit: '5000.00', deductible: '500.00' });
    expect((await claimOn(pol3, { loss: await today(), amount: '400.00' })).eligibility.payable).toBe('0.00'); // below deductible
  });

  it('exclusions: an excluded cause cannot be approved', async () => {
    const pol = await issuePolicy(); const off = await as(EMAILS.claims);
    const r = await claimOn(pol, { loss: await today(), cause: 'RACING' });
    expect(r.eligibility.reasons).toContain('EXCLUDED_CAUSE:RACING');
    await http().post(`/api/v1/claims/${r.id}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    await http().post(`/api/v1/claims/${r.id}/start-review`).set(off).expect(200);
    const a = await http().post(`/api/v1/claims/${r.id}/assessment`).set(off).send({ summary: 'Track day collision', recommendation: 'approve' });
    expect(a.status).toBe(422); expect(a.body.error.code).toBe('NOT_ELIGIBLE_FOR_APPROVAL');
  });

  it('cancelled policy: loss before cancellation still covered, loss after is not', async () => {
    const pol = await issuePolicy();
    await query(`UPDATE policies SET effective_date = current_date - 20 WHERE id=$1`, [pol.policyId]);
    await http().post(`/api/v1/policies/${pol.policyId}/cancel`).set(pol.h).send({ reason: 'moved abroad' }).expect(200);
    await query(`UPDATE policies SET cancelled_at = now() - interval '10 days' WHERE id=$1`, [pol.policyId]);
    expect((await claimOn(pol, { loss: await addDays(await today(), -15) })).eligibility.eligible).toBe(true);
    expect((await claimOn(pol, { loss: await addDays(await today(), -3), cause: 'FIRE' })).eligibility.reasons).toContain('LOSS_AFTER_EXPIRATION');
  });

  it('aggregate limit: a second claim cannot pay beyond the remaining limit', async () => {
    const pol = await issuePolicy({ limit: '5000.00', deductible: '0' });
    const first = await claimOn(pol, { loss: await addDays(await today(), 0), amount: '4000.00' });
    const off = await as(EMAILS.claims);
    await http().post(`/api/v1/claims/${first.id}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) });
    await http().post(`/api/v1/claims/${first.id}/start-review`).set(off);
    await http().post(`/api/v1/claims/${first.id}/assessment`).set(off).send({ summary: 'ok to pay in full', recommendation: 'approve' }).expect(200);
    await http().post(`/api/v1/claims/${first.id}/decision`).set(off).send({ decision: 'approve', reason: 'covered in full' }).expect(201);
    const second = await claimOn(pol, { loss: await today(), amount: '4000.00', cause: 'FIRE' });
    expect(second.eligibility.payable).toBe('1000.00'); // 5000 limit - 4000 already committed
  });
});

describe('appeals', () => {
  async function rejectedClaim() {
    const c = await submittedClaim(); const off = await as(EMAILS.claims);
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/assessment`).set(off).send({ summary: 'Photos look inconsistent', recommendation: 'reject' }).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'reject', reason: 'Inconsistent evidence' }).expect(201);
    return { ...c, off };
  }

  it('policyholder appeals; the original decider cannot review it; a different officer approves -> settlement opens once', async () => {
    const c = await rejectedClaim(); const off2 = await as(EMAILS.claims2);
    expect((await http().post(`/api/v1/claims/${c.claimId}/appeal`).set(await as(EMAILS.holder2)).send({ reason: 'not my claim' })).status).toBe(404);
    const ap = await http().post(`/api/v1/claims/${c.claimId}/appeal`).set(c.h).send({ reason: 'I have the original receipts to prove the loss' });
    expect(ap.status).toBe(201);
    expect((await http().post(`/api/v1/claims/${c.claimId}/appeal`).set(c.h).send({ reason: 'I have the original receipts to prove the loss' })).status).toBe(200); // idempotent
    expect((await http().post(`/api/v1/claims/${c.claimId}/appeal/start-review`).set(c.off)).status).toBe(403); // separation of duties
    await http().post(`/api/v1/claims/${c.claimId}/appeal/start-review`).set(off2).expect(200);
    const d = await http().post(`/api/v1/claims/${c.claimId}/appeal/decision`).set(off2).send({ decision: 'approve', reason: 'New evidence is convincing' });
    expect(d.status).toBe(200); expect(d.body.data.status).toBe('Settlement Pending');
    await http().post(`/api/v1/claims/${c.claimId}/appeal/decision`).set(off2).send({ decision: 'approve', reason: 'New evidence is convincing' }).expect(200);
    expect((await query('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [c.claimId])).rows[0].n).toBe(1);
  });

  it('appeal rejected -> claim can be closed; appeal outside the window is refused', async () => {
    const c = await rejectedClaim(); const off2 = await as(EMAILS.claims2);
    await http().post(`/api/v1/claims/${c.claimId}/appeal`).set(c.h).send({ reason: 'Please reconsider this decision' }).expect(201);
    await http().post(`/api/v1/claims/${c.claimId}/appeal/start-review`).set(off2).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/appeal/decision`).set(off2).send({ decision: 'reject', reason: 'Decision stands' }).expect(200);
    await http().post(`/api/v1/claims/${c.claimId}/close`).set(off2).expect(200);
    expect((await states(c.claimId)).slice(-3)).toEqual(['Appeal Under Review', 'Appeal Rejected', 'Closed']);
    const late = await rejectedClaim();
    // test-only: backdate the rejection (the append-only trigger is disabled just for this statement)
    await query('ALTER TABLE claim_events DISABLE TRIGGER claim_events_no_update');
    await query(`UPDATE claim_events SET at = at - interval '40 days' WHERE claim_id=$1 AND to_state='Rejected'`, [late.claimId]);
    await query('ALTER TABLE claim_events ENABLE TRIGGER claim_events_no_update');
    const r = await http().post(`/api/v1/claims/${late.claimId}/appeal`).set(late.h).send({ reason: 'Too late but trying anyway' });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('APPEAL_WINDOW_CLOSED');
  });
});
