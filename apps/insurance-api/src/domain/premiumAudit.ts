import { query } from '../db';
import { premium } from '../integrations/premiumClient';

/** Integrity audit: recompute every policy premium under its PINNED rule version and compare with what is stored.
 *  expected = engine(quote inputs, policy.rule_version) + sum(applied endorsement deltas). Money math is done in SQL NUMERIC. */
export async function auditPremiums(limit = 2000) {
  const { rows } = await query(`
    SELECT p.id, p.number, p.premium::text AS stored, p.rule_version, q.applicant, q.selections, q.term_start::text AS ts, q.term_end::text AS te, pr.base_premium::text AS base,
           pr.min_age, pr.max_age, pr.requires_underwriting, pr.id AS product_id,
           COALESCE((SELECT sum(premium_delta) FROM endorsements e WHERE e.policy_id=p.id AND e.status='applied'),0)::text AS endorsed
      FROM policies p JOIN quotes q ON q.id=p.quote_id JOIN products pr ON pr.id=p.product_id ORDER BY p.created_at DESC LIMIT $1`, [limit]);
  const mismatches: { policyId: string; number: string; stored: string; expected: string; difference: string; ruleVersion: string }[] = [];
  for (const r of rows) {
    const covs = (await query('SELECT id, code, rate::text AS rate FROM coverages WHERE product_id=$1', [r.product_id])).rows;
    const byId = new Map(covs.map((c) => [c.id, c]));
    const res = await premium.quote({
      rule_version: r.rule_version, evaluation_date: r.ts, product_min_age: r.min_age, product_max_age: r.max_age, requires_underwriting: r.requires_underwriting,
      base_premium: r.base,
      coverages: r.selections.map((s: any) => ({ code: byId.get(s.coverageId)?.code, limit: s.limit, deductible: s.deductible, rate: byId.get(s.coverageId)?.rate })),
      applicant: { date_of_birth: r.applicant.dateOfBirth, region: r.applicant.region, prior_claims: r.applicant.priorClaims ?? 0, risk_class: r.applicant.riskClass ?? 'standard' },
      term_start: r.ts, term_end: r.te,
    });
    if (!res.premium) continue;
    const exp = (await query('SELECT ($1::numeric + $2::numeric)::text AS e, ($3::numeric - $1::numeric - $2::numeric)::text AS d', [res.premium.premium, r.endorsed, r.stored])).rows[0];
    if (Number(exp.d) !== 0) mismatches.push({ policyId: r.id, number: r.number, stored: r.stored, expected: exp.e, difference: exp.d, ruleVersion: r.rule_version });
  }
  return { checked: rows.length, mismatches };
}

/** Payout integrity: any claim approved more than once, or any settlement with more than one successful payment. */
export async function findDuplicatePayouts() {
  const multiPaid = (await query(`SELECT s.claim_id, s.id AS settlement_id, count(*)::int AS successful_payments
      FROM payment_attempts a JOIN settlements s ON s.id=a.settlement_id WHERE a.status='succeeded' GROUP BY 1,2 HAVING count(*) > 1`)).rows;
  const multiApproved = (await query(`SELECT claim_id, count(*)::int AS approvals FROM claim_events WHERE to_state IN ('Approved','Appeal Approved') GROUP BY 1 HAVING count(*) > 1`)).rows;
  return [...multiPaid.map((r) => ({ ...r, kind: 'MULTIPLE_SUCCESSFUL_PAYMENTS' })), ...multiApproved.map((r) => ({ ...r, kind: 'MULTIPLE_APPROVALS' }))];
}
