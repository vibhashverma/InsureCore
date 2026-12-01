import { beforeAll, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { EMAILS, addDays, as, http, issuePolicy, product, setup, today, userId } from './helpers';

beforeAll(setup);

async function quoteBody(code = 'AUTO-STD', over: any = {}) {
  const { p, cov } = await product(code);
  const first = (await product(code)).covs.find((c: any) => c.mandatory);
  const start = over.termStart ?? (await today());
  return { productId: p.id, termStart: start, termEnd: await addDays(start, 365),
    applicant: { fullName: 'Hari Holder', dateOfBirth: '1985-03-10', region: 'NORTH', priorClaims: 0, ...(over.applicant ?? {}) },
    selections: over.selections ?? [{ coverageId: first.id, limit: first.min_limit, deductible: '500.00' }], _cov: cov };
}
const strip = ({ _cov, ...b }: any) => b;

describe('quotes', () => {
  it('creates a quote priced by the Python engine; stores pinned rule version; money is a decimal string', async () => {
    const h = await as(EMAILS.holder);
    const r = await http().post('/api/v1/quotes').set(h).send(strip(await quoteBody()));
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('quoted');
    expect(r.body.data.premium).toMatch(/^\d+\.\d{2}$/);
    expect(r.body.data.rule_version).toBe('2026.1');
    expect(r.body.data.breakdown.coverage_lines[0].code).toBe('COLLISION');
  });

  it('rejects invalid input: limit out of range, deductible >= limit, missing mandatory coverage, duplicate coverage', async () => {
    const h = await as(EMAILS.holder);
    const b: any = await quoteBody();
    const c = b.selections[0].coverageId;
    const post = (sel: any[]) => http().post('/api/v1/quotes').set(h).send({ ...strip(b), selections: sel });
    expect((await post([{ coverageId: c, limit: '1.00', deductible: '0.00' }])).body.error.code).toBe('LIMIT_OUT_OF_RANGE');
    expect((await post([{ coverageId: c, limit: '5000.00', deductible: '5000.00' }])).body.error.code).toBe('DEDUCTIBLE_TOO_HIGH');
    const { covs } = await product('AUTO-STD'); const theft = covs.find((x: any) => x.code === 'THEFT');
    expect((await post([{ coverageId: theft.id, limit: '5000.00', deductible: '0.00' }])).body.error.code).toBe('MANDATORY_COVERAGE_MISSING');
    expect((await post([{ coverageId: c, limit: '5000.00', deductible: '0' }, { coverageId: c, limit: '5000.00', deductible: '0' }])).status).toBe(400);
    expect((await post([{ coverageId: c, limit: 5000 as any, deductible: '0' }])).status).toBe(400); // floats rejected: money must be strings
  });

  it('rejects ineligible applicants (age) and past start dates with reasons', async () => {
    const h = await as(EMAILS.holder);
    const young = await http().post('/api/v1/quotes').set(h).send(strip(await quoteBody('AUTO-STD', { applicant: { dateOfBirth: '2015-01-01' } })));
    expect(young.status).toBe(422); expect(young.body.error.code).toBe('INELIGIBLE');
    expect(JSON.stringify(young.body.error.details)).toContain('AGE_OUT_OF_RANGE');
    const past = await http().post('/api/v1/quotes').set(h).send(strip(await quoteBody('AUTO-STD', { termStart: await addDays(await today(), -3) })));
    expect(past.status).toBe(422);
  });

  it('fails safe (503, no internals) when the premium service is unreachable', async () => {
    const { config } = await import('../src/config');
    const old = config.premiumUrl; (config as any).premiumUrl = 'http://127.0.0.1:1';
    try {
      const r = await http().post('/api/v1/quotes').set(await as(EMAILS.holder)).send(strip(await quoteBody()));
      expect(r.status).toBe(503); expect(r.body.error.code).toBe('PREMIUM_UNAVAILABLE');
      expect(JSON.stringify(r.body)).not.toMatch(/ECONN|stack/);
    } finally { (config as any).premiumUrl = old; }
  });

  it('HEALTH product is referred to underwriting; decision -> accept -> issue; decision is idempotent', async () => {
    const h = await as(EMAILS.holder); const uw = await as(EMAILS.uw);
    const b: any = await quoteBody('HEALTH-BASIC', { selections: undefined });
    const q = await http().post('/api/v1/quotes').set(h).send(strip(b));
    expect(q.status).toBe(201); expect(q.body.data.status).toBe('referred');
    expect((await http().post(`/api/v1/quotes/${q.body.data.id}/accept`).set(h)).status).toBe(409); // cannot accept before UW
    expect((await http().post(`/api/v1/quotes/${q.body.data.id}/decision`).set(h).send({ decision: 'approve', reason: 'self approve' })).status).toBe(403);
    const d = await http().post(`/api/v1/quotes/${q.body.data.id}/decision`).set(uw).send({ decision: 'approve', reason: 'Acceptable risk profile' });
    expect(d.body.data.status).toBe('approved');
    expect((await http().post(`/api/v1/quotes/${q.body.data.id}/decision`).set(uw).send({ decision: 'approve', reason: 'Acceptable risk profile' })).status).toBe(200);
    expect((await http().post(`/api/v1/quotes/${q.body.data.id}/accept`).set(h)).body.data.status).toBe('accepted');
    expect((await http().post(`/api/v1/quotes/${q.body.data.id}/issue`).set(h)).status).toBe(201);
  });

  it('an expired quote cannot be accepted', async () => {
    const h = await as(EMAILS.holder);
    const q = await http().post('/api/v1/quotes').set(h).send(strip(await quoteBody()));
    await query(`UPDATE quotes SET expires_at = now() - interval '1 day' WHERE id=$1`, [q.body.data.id]);
    const r = await http().post(`/api/v1/quotes/${q.body.data.id}/accept`).set(h);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('QUOTE_EXPIRED');
  });

  it('record-level access: other holders get 404; agent scope enforced', async () => {
    const q = await http().post('/api/v1/quotes').set(await as(EMAILS.holder)).send(strip(await quoteBody()));
    expect((await http().get(`/api/v1/quotes/${q.body.data.id}`).set(await as(EMAILS.holder2))).status).toBe(404);
    expect((await http().get(`/api/v1/quotes/${q.body.data.id}`).set(await as(EMAILS.agent))).status).toBe(200);   // holder's own agent
    expect((await http().get(`/api/v1/quotes/${q.body.data.id}`).set(await as(EMAILS.agent2))).status).toBe(404);  // someone else's agent
    const body = { ...strip(await quoteBody()), customerId: await userId(EMAILS.holder) };
    expect((await http().post('/api/v1/quotes').set(await as(EMAILS.agent2)).send(body)).status).toBe(403);        // agent scope violation
    expect((await http().post('/api/v1/quotes').set(await as(EMAILS.agent)).send(body)).status).toBe(201);
    expect((await http().post('/api/v1/quotes').set(await as(EMAILS.claims)).send(strip(await quoteBody()))).status).toBe(403);
  });

  it('lists with pagination and status filter', async () => {
    const r = await http().get('/api/v1/quotes?limit=2&offset=0&status=quoted').set(await as(EMAILS.holder));
    expect(r.status).toBe(200); expect(r.body.data.length).toBeLessThanOrEqual(2); expect(r.body.page.total).toBeGreaterThan(0);
    expect((await http().get('/api/v1/quotes?limit=1000').set(await as(EMAILS.holder))).status).toBe(400);
  });
});

describe('policies', () => {
  it('issue is idempotent: a second issue returns the SAME policy, no duplicate', async () => {
    const pol = await issuePolicy();
    const again = await http().post(`/api/v1/quotes/${pol.quoteId}/issue`).set(pol.h);
    expect(again.status).toBe(200); expect(again.body.data.id).toBe(pol.policyId);
    expect((await query('SELECT count(*)::int n FROM policies WHERE quote_id=$1', [pol.quoteId])).rows[0].n).toBe(1);
  });

  it('concurrent issue requests create exactly one policy', async () => {
    const { p, covs } = await product('AUTO-STD'); const h = await as(EMAILS.holder);
    const c = covs.find((x: any) => x.mandatory); const start = await today();
    const q = await http().post('/api/v1/quotes').set(h).send({ productId: p.id, termStart: start, termEnd: await addDays(start, 365),
      applicant: { fullName: 'X Y', dateOfBirth: '1985-03-10', region: 'NORTH' }, selections: [{ coverageId: c.id, limit: '10000.00', deductible: '0' }] });
    await http().post(`/api/v1/quotes/${q.body.data.id}/accept`).set(h);
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => http().post(`/api/v1/quotes/${q.body.data.id}/issue`).set(h)));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect((await query('SELECT count(*)::int n FROM policies WHERE quote_id=$1', [q.body.data.id])).rows[0].n).toBe(1);
  });

  it('masks national id for non-owners; owner sees it', async () => {
    const pol = await issuePolicy();
    const own = await http().get(`/api/v1/policies/${pol.policyId}`).set(pol.h);
    expect(own.body.data.insuredParties[0].national_id).toBe('SYN-123456');
    const uw = await http().get(`/api/v1/policies/${pol.policyId}`).set(await as(EMAILS.uw));
    expect(uw.body.data.insuredParties[0].national_id).toBe('***456');
    expect((await http().get(`/api/v1/policies/${pol.policyId}`).set(await as(EMAILS.holder2))).status).toBe(404);
  });

  it('cancel is idempotent; renewal outside window is refused', async () => {
    const pol = await issuePolicy();
    expect((await http().post(`/api/v1/policies/${pol.policyId}/renew`).set(pol.h)).body.error.code).toBe('RENEWAL_WINDOW_NOT_OPEN');
    expect((await http().post(`/api/v1/policies/${pol.policyId}/cancel`).set(pol.h).send({ reason: 'sold the car' })).body.data.status).toBe('cancelled');
    expect((await http().post(`/api/v1/policies/${pol.policyId}/cancel`).set(pol.h).send({ reason: 'sold the car' })).status).toBe(200);
  });

  it('renewal inside the window re-rates under the CURRENT rule; old policy keeps its version; renewing twice returns the same renewal', async () => {
    const pol = await issuePolicy();
    await query(`UPDATE policies SET effective_date = current_date - 335, expiration_date = current_date + 30, rule_version='2025.1' WHERE id=$1`, [pol.policyId]);
    const r = await http().post(`/api/v1/policies/${pol.policyId}/renew`).set(pol.h);
    expect(r.status).toBe(201);
    expect(r.body.data.rule_version).toBe('2026.1');
    expect(r.body.data.renewed_from).toBe(pol.policyId);
    const old = (await query('SELECT rule_version FROM policies WHERE id=$1', [pol.policyId])).rows[0];
    expect(old.rule_version).toBe('2025.1'); // never silently changed
    const again = await http().post(`/api/v1/policies/${pol.policyId}/renew`).set(pol.h);
    expect(again.status).toBe(200); expect(again.body.data.id).toBe(r.body.data.id);
  });

  it('endorsement: premium delta computed under the PINNED rule version; underwriter approval applies it once', async () => {
    const pol = await issuePolicy({ limit: '20000.00' });
    await query(`UPDATE policies SET rule_version='2025.1' WHERE id=$1`, [pol.policyId]);
    await query(`UPDATE quotes SET rule_version='2025.1' WHERE id=$1`, [pol.quoteId]);
    const eff = await addDays(await today(), 1);
    const e = await http().post(`/api/v1/policies/${pol.policyId}/endorsements`).set(pol.h).send({ type: 'limit_change', effectiveDate: eff, change: { coverageId: pol.coverageId, newLimit: '40000.00' } });
    expect(e.status).toBe(201); expect(Number(e.body.data.premium_delta)).toBeGreaterThan(0);
    const before = (await query('SELECT premium FROM policies WHERE id=$1', [pol.policyId])).rows[0].premium;
    expect((await http().post(`/api/v1/endorsements/${e.body.data.id}/decision`).set(pol.h).send({ decision: 'approve', reason: 'self approve' })).status).toBe(403);
    const uw = await as(EMAILS.uw);
    const d1 = await http().post(`/api/v1/endorsements/${e.body.data.id}/decision`).set(uw).send({ decision: 'approve', reason: 'Within appetite' });
    const d2 = await http().post(`/api/v1/endorsements/${e.body.data.id}/decision`).set(uw).send({ decision: 'approve', reason: 'Within appetite' });
    expect(d1.body.data.status).toBe('applied'); expect(d2.status).toBe(200);
    const after = (await query('SELECT premium, rule_version FROM policies WHERE id=$1', [pol.policyId])).rows[0];
    expect(after.rule_version).toBe('2025.1');
    expect((await query('SELECT $1::numeric + $2::numeric AS s', [before, e.body.data.premium_delta])).rows[0].s).toBe(after.premium); // applied exactly once
    const lim = (await query('SELECT limit_amount FROM policy_coverages WHERE policy_id=$1', [pol.policyId])).rows[0].limit_amount;
    expect(lim).toBe('40000.00');
  });

  it('endorsement validation: past effective date and coverage out of range', async () => {
    const pol = await issuePolicy();
    const bad = await http().post(`/api/v1/policies/${pol.policyId}/endorsements`).set(pol.h).send({ type: 'limit_change', effectiveDate: await addDays(await today(), -1), change: { coverageId: pol.coverageId, newLimit: '30000.00' } });
    expect(bad.body.error.code).toBe('INVALID_EFFECTIVE_DATE');
    const big = await http().post(`/api/v1/policies/${pol.policyId}/endorsements`).set(pol.h).send({ type: 'limit_change', effectiveDate: await today(), change: { coverageId: pol.coverageId, newLimit: '9999999.00' } });
    expect(big.body.error.code).toBe('LIMIT_OUT_OF_RANGE');
  });
});
