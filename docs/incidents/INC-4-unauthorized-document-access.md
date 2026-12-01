# INC-4 — Unauthorized access to another customer's document metadata (real defect)

**Severity:** high (privacy). **Found by:** reviewing authorization code paths for "same input, two meanings".

## Reproduce (failing test before the fix)
```
× INC-4 … claimId + policyId together cannot be used to read another customer's policy document metadata
  → expected '{"data":[{"id":"4860f730-…' not to contain 'secret-schedule'
```
`GET /api/v1/documents?claimId=<attacker's own claim>&policyId=<victim's policy>` returned the **victim's** document list (`secret-schedule.pdf`, kind, size, ids).

## Inspect
Authorization probed only `claim_id` (the attacker owns it ⇒ allowed) but the SQL was `WHERE claim_id=$1 OR policy_id=$2`, so the unauthorized second target was queried too. `document_access_log` records *downloads*, not list calls, so there was no denial log for this path (second gap).

## Root cause
Authorization and data selection used different logic: the check covered one parameter, the query used two.

## Fix
`routes/documents.ts`: query schema `refine(exactly one of claimId|policyId)` ⇒ `400`; SQL uses the single authorized target (`claim_id=$1` **or** `policy_id=$1`). Content download was never affected (it authorizes the concrete document).

## Regression test
`incidents.test.ts › INC-4`: combined params ⇒ 400 and no leaked name; `?policyId=<victim>` as attacker ⇒ 404; victim ⇒ sees own list. Security suite re-run: document matrix still green (owner / agent / assigned officer allowed; others 404; finance/underwriter/admin denied; denials logged).

## Prevention
Rule adopted: *the object that was authorized is the object that is queried* (derive the query from the authorized target, don't re-parse inputs). Documented in PR checklist ("authorization enforced server-side, record-level").

## Recovery / follow-up
Review access logs for list calls with both params (add list-call logging as a TODO); metadata only was exposed (not file bytes). Rotate nothing; notify affected customers if real.
