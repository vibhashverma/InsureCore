# INC-3 — Claim approved although evidence became incomplete (real defect)

**Severity:** high. **Found by:** reviewing my own workflow against the capstone ("documented business rules") — the completeness check ran at *submission* and *assessment*, but not at *approval*.

## Reproduce (failing test before the fix)
`evidence/assessment-15-incidents/before-fix-reproduction.txt`:
```
× INC-3 … approving after a document was rejected by post-processing is refused
  → expected 201 to be 422
```
Sequence: evidence complete → assessment recorded → the document-integrity job marks `police_report` as `rejected` → officer approves → **201, settlement created** with a required document missing.

## Inspect
```sql
SELECT kind, status FROM documents WHERE claim_id = '…';           -- police_report | rejected
SELECT to_state, at FROM claim_events WHERE claim_id='…' ORDER BY id;  -- Assessment Complete … Approved
```
`evidenceStatus()` (which ignores `rejected` documents) would have reported `missing: [police_report]` at decision time, but was never called there.

## Root cause
Completeness was treated as a point-in-time check instead of a **precondition of the decision**. Evidence can regress after the check (integrity failure, officer rejects a file, re-upload).

## Fix
`routes/claims.ts` approve path: `evidenceStatus()` re-run inside the decision transaction → `422 EVIDENCE_INCOMPLETE {missing:[…]}`; no settlement is created.

## Regression test
`incidents.test.ts › INC-3` (passes after fix; also asserts 0 settlements). Related: `claims.test.ts › assessment is refused while evidence is missing`.

## Prevention
Every irreversible step (approve, pay) re-validates its preconditions inside its own transaction. Review checklist item added to the PR template ("idempotency/concurrency considered for state changes").

## Recovery
Claims approved before the fix: query `claims` with `status` ≥ `Approved` joined to required evidence kinds; any with a missing/rejected required document → hold payout (settlement stays `pending`) and request evidence.
