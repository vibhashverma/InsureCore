# INC-1 — Duplicate settlement (simulated)

**Severity:** critical (money). **Origin:** simulation — the safeguards were deliberately dropped in a throw-away database (`insurecore_incident`) to reproduce the bug *class*; production schema was never altered.

## Reproduce
`node simulator/incidents/duplicate-settlement.mjs` → output saved at `evidence/assessment-15-incidents/INC-1-duplicate-settlement-simulation.txt`:
```
STEP 2  REPRODUCED: 2 settlements exist for ONE claim
STEP 3  DETECTED: [{"claim_id":"…","settlements":2,"total_exposure":"900.00"}]
```
Two concurrent "open settlement" handlers each ran *check-then-insert* (`SELECT … none found` → `INSERT`) without a lock or a unique constraint.

## Inspect
* Data: `SELECT claim_id, count(*), sum(amount) FROM settlements GROUP BY 1 HAVING count(*)>1` (also `findDuplicatePayouts()` / `GET /admin/integrity` which additionally flags >1 `Approved` events and >1 successful payment attempts).
* Logs: duplicate `settlement.open` audit rows with different `request_id`s milliseconds apart.

## Root cause
Business invariant "one settlement per claim" lived only in application code (check-then-act race). No database constraint backed it.

## Fix (already in the shipped schema; the simulation proves why)
* `UNIQUE(settlements.claim_id)`; `INSERT … ON CONFLICT (claim_id) DO NOTHING`.
* Claim row locked (`FOR UPDATE`) in `transition()`; decision replay returns the existing result.
* Partial unique index `payment_one_active_idx` so a duplicate cannot be *paid* even if rows existed.

## Regression tests
`capstone.test.ts` — 4 concurrent approvals ⇒ 1 settlement; direct `INSERT` of a 2nd settlement rejected; 2 active attempts rejected. `incidents.test.ts` INC-1 — schema guard asserts both constraints exist (a migration dropping them fails CI) and the duplicate detector is clean on healthy data.

## Prevention
Invariants are enforced by the database, not by hope. CI runs the schema guard. `/admin/integrity` is scheduled (cron/monitor) and alerts on any row.

## Recovery runbook
1. Freeze payouts (set `SANDBOX_ENABLED`/disable pay route or stop finance users).
2. Run the detector; for each duplicate keep the earliest settlement.
3. If the duplicate has **no** payment attempts → delete it (script step 4). If it was **paid** → escalate to finance for provider refund/reversal (never delete rows that moved money); record in audit.
4. Re-add constraints (step 5) and re-run the detector.
