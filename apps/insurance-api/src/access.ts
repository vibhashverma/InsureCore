import type { AuthUser } from './http';

/** Record-level access predicates. Each returns a SQL fragment (alias-qualified) + params offset.
 *  Resource-level checks live HERE, server-side, and are used by every list AND detail query. */
export interface Pred { sql: string; params: unknown[] }

const agentCustomers = (p: string) => `SELECT id FROM users WHERE agent_id = ${p}`;

export function quoteVisible(u: AuthUser, alias = 'q', start = 1): Pred {
  const a = alias;
  switch (u.role) {
    case 'policyholder': return { sql: `${a}.customer_id = $${start}`, params: [u.id] };
    case 'agent': return { sql: `(${a}.agent_id = $${start} OR ${a}.customer_id IN (${agentCustomers('$' + start)}))`, params: [u.id] };
    case 'underwriter': case 'administrator': return { sql: 'TRUE', params: [] };
    default: return { sql: 'FALSE', params: [] };
  }
}

export function policyVisible(u: AuthUser, alias = 'p', start = 1): Pred {
  const a = alias;
  switch (u.role) {
    case 'policyholder': return { sql: `${a}.holder_id = $${start}`, params: [u.id] };
    case 'agent': return { sql: `(${a}.agent_id = $${start} OR ${a}.holder_id IN (${agentCustomers('$' + start)}))`, params: [u.id] };
    case 'underwriter': case 'administrator': return { sql: 'TRUE', params: [] };
    default: return { sql: 'FALSE', params: [] };
  }
}

export function claimVisible(u: AuthUser, alias = 'c', start = 1): Pred {
  const a = alias;
  switch (u.role) {
    case 'policyholder': return { sql: `${a}.claimant_id = $${start}`, params: [u.id] };
    case 'agent': return { sql: `${a}.claimant_id IN (${agentCustomers('$' + start)})`, params: [u.id] };
    case 'claims_officer': return { sql: `(${a}.assigned_to = $${start} OR ${a}.status IN ('Pending Assignment','Appeal Submitted'))`, params: [u.id] };
    case 'finance_officer': return { sql: `EXISTS (SELECT 1 FROM settlements s WHERE s.claim_id = ${a}.id)`, params: [] };
    case 'administrator': return { sql: 'TRUE', params: [] };
    default: return { sql: 'FALSE', params: [] };
  }
}

/** Fields stripped from claim payloads depending on role (sensitive-field handling). */
export function serializeClaim(row: any, u: AuthUser) {
  const out = { ...row };
  if (u.role === 'finance_officer' || u.role === 'administrator') {
    delete out.description; // free-text may contain personal/health details; not needed to pay or administer
    delete out.eligibility;
  }
  return out;
}

export const maskNationalId = (v: string | null, canSee: boolean) => (v == null ? null : canSee ? v : '***' + v.slice(-3));
