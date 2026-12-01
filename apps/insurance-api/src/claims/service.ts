import type { PoolClient } from 'pg';
import { premium } from '../integrations/premiumClient';
import { fromCents, toCents } from '../money';
import type { Ctx } from '../http';
import { transition } from './stateMachine';
import { notify } from '../notifications';
import { audit } from '../audit';

/** Required evidence per cause. Claim is "complete" when every required kind has >=1 processed/uploaded document. */
export const EVIDENCE_REQUIREMENTS: Record<string, string[]> = {
  COLLISION: ['police_report', 'photos', 'repair_estimate'],
  THEFT: ['police_report', 'proof_of_ownership'],
  FIRE: ['fire_report', 'photos'],
  WATER_DAMAGE: ['photos', 'repair_estimate'],
  BURGLARY: ['police_report', 'proof_of_ownership'],
  TRIP_CANCEL: ['cancellation_notice', 'receipts'],
  BAGGAGE_LOSS: ['airline_report', 'receipts'],
  HOSPITALIZATION: ['medical_report', 'receipts'],
};
export const DEFAULT_EVIDENCE = ['incident_report'];
export const requiredEvidence = (cause: string) => EVIDENCE_REQUIREMENTS[cause] ?? DEFAULT_EVIDENCE;

export async function evidenceStatus(c: { query: any }, claim: { id: string; cause_code: string }) {
  const required = requiredEvidence(claim.cause_code);
  const { rows } = await c.query(`SELECT DISTINCT kind FROM documents WHERE claim_id=$1 AND status <> 'rejected'`, [claim.id]);
  const have = new Set(rows.map((r: any) => r.kind));
  const missing = required.filter((k) => !have.has(k));
  return { required, missing, complete: missing.length === 0 };
}

/** Eligibility vs the policy as issued: dates (half-open [effective, expiration)), coverage, exclusions, limit; uses the policy's PINNED rule version. */
export async function computeEligibility(c: { query: any }, claim: { id?: string; policy_id: string; coverage_id: string; cause_code: string; loss_date: string; amount_claimed: string }, requestId?: string) {
  const p = (await c.query('SELECT * FROM policies WHERE id=$1', [claim.policy_id])).rows[0];
  const pc = (await c.query('SELECT * FROM policy_coverages WHERE policy_id=$1 AND coverage_id=$2', [claim.policy_id, claim.coverage_id])).rows[0];
  if (!pc) return { policy: p, calc: { eligible: false, reasons: ['COVERAGE_NOT_ON_POLICY'], payable: '0.00' } };
  const excl = (await c.query(
    `SELECT cause_code FROM exclusions WHERE product_id=$1 AND (coverage_id IS NULL OR coverage_id=$2)`, [p.product_id, claim.coverage_id])).rows.map((r: any) => r.cause_code);
  // previously settled amounts on this policy+coverage (excluding this claim) reduce remaining aggregate limit
  const paid = (await c.query(
    `SELECT COALESCE(sum(s.amount),0)::text AS t FROM settlements s JOIN claims cl ON cl.id=s.claim_id
      WHERE cl.policy_id=$1 AND cl.coverage_id=$2 AND s.status IN ('payment_pending','paid','reconciled','approved','pending') AND ($3::uuid IS NULL OR cl.id <> $3)`,
    [claim.policy_id, claim.coverage_id, claim.id ?? null])).rows[0].t;
  // A cancelled policy still covers losses that happened BEFORE cancellation: coverage window ends at the cancellation date.
  const cancelledOn = p.cancelled_at ? (await c.query(`SELECT ($1::timestamptz)::date::text AS d`, [p.cancelled_at])).rows[0].d : null;
  const expiration = cancelledOn && cancelledOn < p.expiration_date ? cancelledOn : p.expiration_date;
  const calc = await premium.claimCalc({
    rule_version: p.rule_version, limit: pc.limit_amount, deductible: pc.deductible, amount_claimed: claim.amount_claimed,
    previously_paid: paid, effective_date: p.effective_date, expiration_date: expiration, loss_date: claim.loss_date,
    cause_code: claim.cause_code, excluded_causes: excl, policy_status: p.status === 'expired' ? 'expired' : 'active',
  }, requestId);
  return { policy: p, calc };
}

/** Creates the (single) settlement for an approved claim and moves the claim to Settlement Pending. UNIQUE(claim_id) is the backstop. */
export async function openSettlement(c: PoolClient, ctx: Ctx, claimId: string, amount: string) {
  if (toCents(amount) <= 0n) throw new Error('settlement amount must be positive');
  const ins = await c.query(`INSERT INTO settlements(claim_id, amount) VALUES ($1,$2) ON CONFLICT (claim_id) DO NOTHING RETURNING *`, [claimId, fromCents(toCents(amount))]);
  const s = ins.rows[0] ?? (await c.query('SELECT * FROM settlements WHERE claim_id=$1', [claimId])).rows[0];
  await transition(c, ctx, claimId, 'Settlement Pending', { system: true, reason: 'Settlement opened' });
  await audit(c, ctx, 'settlement.open', 'settlement', s.id, { claimId, amount: s.amount });
  const claim = (await c.query('SELECT claimant_id, number FROM claims WHERE id=$1', [claimId])).rows[0];
  await notify(c, claim.claimant_id, `Claim ${claim.number} approved`, `Settlement of ${s.amount} is being processed.`);
  return s;
}
