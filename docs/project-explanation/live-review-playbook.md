# Live technical review playbook

## 1. Trace one journey, browser → database → back (claim approval)
1. `apps/web/src/app/(app)/claims/[id]/page.tsx` — officer clicks **Approve claim** → `useAction('/claims/:id/decision', {idempotent:true})` sends `Idempotency-Key`.
2. Next.js rewrites `/api/v1/*` → Express (`next.config.mjs`).
3. `http.ts route()` → `authenticate()` (JWT + live session row) → permission `claim:review` → zod body.
4. `routes/claims.ts` decision handler → `tx()` → `loadClaim(..., lock=true)` (record-level predicate + `FOR UPDATE`) → assignee check.
5. Re-check evidence (`evidenceStatus`) and eligibility (`computeEligibility` → HTTP → `engine.calculate_claim`, pinned `rule_version`).
6. `transition(c, ctx, id, 'Approved', {patch})` → update + `claim_events` row; `openSettlement()` → `INSERT … ON CONFLICT (claim_id) DO NOTHING` → `transition('Settlement Pending')`; `audit()`; `notify()` enqueues jobs — one COMMIT.
7. Response 201 → React Query invalidates → timeline shows the new states.

## 2. If an evaluator introduces a failure
| Step | How |
|---|---|
| Reproduce | write the smallest failing test (`apps/insurance-api/test/incidents.test.ts` pattern) or replay the request with curl using the `requestId` the UI shows |
| Inspect logs | `.run/api.log` (JSON; filter `requestId`), premium-service log has the same id |
| Inspect data | `claim_events` (who/when/what), `audit_logs`, `payment_attempts`, `webhook_events`, `document_access_log`, `GET /admin/integrity` |
| Root cause | ask: which invariant was not enforced by the database? which precondition was not re-validated? which identifier was not correlated? |
| Fix + test | smallest change + a regression test that fails before and passes after (save both outputs) |
| Prevent | constraint / re-validation inside the irreversible step / recovery endpoint / checklist item |

Typical injectable failures and where they hit: provider timeout (`POST /sandbox/behavior {timeout}`), duplicate webhook (`/sandbox/payments/:ref/deliver {duplicate:true}`), stale worker (kill worker, `recoverStale`), policy date edge (`UPDATE policies SET expiration_date=current_date`), missing evidence (`UPDATE documents SET status='rejected'`), wrong rule version (`UPDATE policies SET rule_version=…` → `/admin/integrity`).

## 3. Likely change requests (and the file to touch)
* Appeal window length → `config.ts` `claimAppealDays` + `claims.test.ts` (late-appeal test).
* New exclusion → `seed.ts`/SQL row in `exclusions`; claim with that `causeCode` becomes ineligible.
* New rating rule → procedure in `docs/governance/git-governance.md` (new version, never edit old).
* New claim state / transition → `claims/stateMachine.ts` table + a transition test.
* New role permission → `role_permissions` rows (new migration) + route `perm`.
* Upload limit / allowed types → `MAX_UPLOAD_BYTES`, `ALLOWED_TYPES` in `integrations/storage.ts`.

## 4. Distinguish completed from mocked (say this explicitly)
Real: API, DB, premium & analytics services, worker, UI, tests. Sandbox/mock: payment provider, object storage, identity, email/SMS. Not done: cloud deployment/HTTPS, GitHub-hosted CI & branch protection, Docker run. (See `PROJECT_STATUS.md`.)

## 4b. Query/API decisions you may be asked to explain
* Why `FOR UPDATE OF c` with a visibility predicate: lock only the claim row that passed record-level access.
* Why a partial unique index for payments: allows many *failed* attempts but only one live/successful one.
* Why composite `(claimant_id, created_at DESC)`: serves the filter and the ORDER BY/LIMIT without a sort (11.6 ms → 0.3 ms at 50k rows).
* Why `204`/`200 replay` instead of an error on duplicate approval: idempotent clients (retries) must get the same answer.

## 5. Use of AI assistants
This project was produced with an AI coding assistant. The learner remains responsible for correctness, security, licensing and being able to explain every component; use this playbook and `reports/project-explanation` to prepare, and read the code paths listed above before the review.
