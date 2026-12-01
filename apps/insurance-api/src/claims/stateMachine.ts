import type { PoolClient } from 'pg';
import { AppError, conflict, forbidden, notFound } from '../errors';
import type { Ctx, Role } from '../http';

export const STATES = [
  'Draft', 'Submitted', 'Incomplete', 'Pending Assignment', 'Assigned', 'Under Review', 'Awaiting Evidence',
  'Assessment Pending', 'Assessment Complete', 'Approved', 'Rejected', 'Appeal Submitted', 'Appeal Under Review',
  'Appeal Approved', 'Appeal Rejected', 'Settlement Pending', 'Settlement Approved', 'Payment Pending', 'Paid',
  'Payment Failed', 'Reconciliation Pending', 'Closed',
] as const;
export type State = (typeof STATES)[number];

type Actor = Role | 'system';
/** Explicit transition table. Anything not listed is rejected with 409 INVALID_TRANSITION. */
export const TRANSITIONS: { from: State; to: State; by: Actor[] }[] = [
  { from: 'Draft', to: 'Submitted', by: ['policyholder', 'agent'] },
  { from: 'Submitted', to: 'Incomplete', by: ['system'] },
  { from: 'Submitted', to: 'Pending Assignment', by: ['system'] },
  { from: 'Incomplete', to: 'Pending Assignment', by: ['system'] },
  { from: 'Pending Assignment', to: 'Assigned', by: ['claims_officer'] },
  { from: 'Assigned', to: 'Assigned', by: ['claims_officer'] }, // reassignment
  { from: 'Assigned', to: 'Under Review', by: ['claims_officer'] },
  { from: 'Under Review', to: 'Awaiting Evidence', by: ['claims_officer'] },
  { from: 'Awaiting Evidence', to: 'Under Review', by: ['system'] },
  { from: 'Under Review', to: 'Assessment Pending', by: ['claims_officer'] },
  { from: 'Assessment Pending', to: 'Assessment Complete', by: ['claims_officer'] },
  { from: 'Assessment Complete', to: 'Approved', by: ['claims_officer'] },
  { from: 'Assessment Complete', to: 'Rejected', by: ['claims_officer'] },
  { from: 'Rejected', to: 'Appeal Submitted', by: ['policyholder', 'agent'] },
  { from: 'Rejected', to: 'Closed', by: ['claims_officer'] },
  { from: 'Appeal Submitted', to: 'Appeal Under Review', by: ['claims_officer'] },
  { from: 'Appeal Under Review', to: 'Appeal Approved', by: ['claims_officer'] },
  { from: 'Appeal Under Review', to: 'Appeal Rejected', by: ['claims_officer'] },
  { from: 'Appeal Rejected', to: 'Closed', by: ['claims_officer'] },
  { from: 'Approved', to: 'Settlement Pending', by: ['system'] },
  { from: 'Appeal Approved', to: 'Settlement Pending', by: ['system'] },
  { from: 'Settlement Pending', to: 'Settlement Approved', by: ['finance_officer'] },
  { from: 'Settlement Approved', to: 'Payment Pending', by: ['finance_officer', 'system'] },
  { from: 'Payment Failed', to: 'Payment Pending', by: ['finance_officer', 'system'] },
  { from: 'Payment Pending', to: 'Paid', by: ['system'] },
  { from: 'Payment Pending', to: 'Payment Failed', by: ['system'] },
  { from: 'Paid', to: 'Reconciliation Pending', by: ['system'] },
  { from: 'Reconciliation Pending', to: 'Closed', by: ['finance_officer'] },
];

export function canTransition(from: State, to: State) {
  return TRANSITIONS.some((t) => t.from === from && t.to === to);
}

const PATCHABLE = new Set(['assigned_to', 'decision', 'decision_reason', 'decided_by', 'approved_amount', 'eligibility', 'rule_version']);

export interface TransitionOpts {
  reason?: string;
  idempotencyKey?: string;
  documentIds?: string[];
  system?: boolean; // internal automatic step (still validated against the table)
  patch?: Record<string, unknown>;
}

/**
 * The ONLY way a claim's status changes. Must be called inside a transaction.
 *  - Locks the claim row (SELECT ... FOR UPDATE) => concurrent transitions serialize; the loser re-reads fresh state.
 *  - Idempotent: same Idempotency-Key replays the stored outcome; re-requesting the state the claim is already in is a no-op.
 *  - Validates the transition against TRANSITIONS and the actor's role; writes an immutable claim_events row.
 */
export async function transition(c: PoolClient, ctx: Ctx, claimId: string, to: State, opts: TransitionOpts = {}) {
  const { rows } = await c.query('SELECT * FROM claims WHERE id=$1 FOR UPDATE', [claimId]);
  const claim = rows[0];
  if (!claim) throw notFound('Claim');
  const from = claim.status as State;

  if (opts.idempotencyKey) {
    const seen = await c.query('SELECT to_state FROM claim_events WHERE claim_id=$1 AND idempotency_key=$2', [claimId, opts.idempotencyKey]);
    if (seen.rows[0]) return { claim, replayed: true };
  }
  const rule = TRANSITIONS.find((t) => t.from === from && t.to === to);
  if (!rule) {
    if (from === to) return { claim, replayed: true }; // already there: idempotent no-op, NO second event
    throw conflict('INVALID_TRANSITION', `Claim cannot move from '${from}' to '${to}'`, { from, to });
  }
  const actor: Actor = opts.system ? 'system' : ctx.user!.role;
  if (!rule.by.includes(actor)) throw forbidden(`Role '${actor}' may not move a claim from '${from}' to '${to}'`);

  const sets = ['status=$2', 'version=version+1', 'updated_at=now()'];
  const params: unknown[] = [claimId, to];
  for (const [k, v] of Object.entries(opts.patch ?? {})) {
    if (!PATCHABLE.has(k)) throw new AppError(500, 'INTERNAL_ERROR', 'bad patch column');
    params.push(v instanceof Object ? JSON.stringify(v) : v);
    sets.push(`${k}=$${params.length}`);
  }
  const upd = await c.query(`UPDATE claims SET ${sets.join(', ')} WHERE id=$1 RETURNING *`, params);
  await c.query(
    `INSERT INTO claim_events(claim_id, from_state, to_state, actor_id, actor_role, reason, idempotency_key, document_ids, rule_version, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [claimId, from, to, ctx.user?.id ?? null, actor, opts.reason ?? null, opts.idempotencyKey ?? null, opts.documentIds ?? [], claim.rule_version, ctx.requestId]);
  return { claim: upd.rows[0], replayed: false };
}
