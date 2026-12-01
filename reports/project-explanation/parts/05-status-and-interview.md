## 68. All 15 assessments and completion status

Labels: **Verified** = implemented and demonstrated by real test output/screenshots on the author's machine · **Mocked** = implemented against a sandbox/mock · **Partial** · **Not verified** = written but never executed · **Not done**.

| # | Assessment | Status | Evidence | Main caveat |
|---|---|---|---|---|
| 01 | Insurance frontend | **Verified** | 12 e2e + 12 unit tests; screenshots in `evidence/assessment-01-frontend` | no formal WCAG/axe audit |
| 02 | Backend APIs | **Verified** | 90 API tests, OpenAPI | – |
| 03 | Database | **Verified** | 31 tables, constraints, triggers, migrations, ER + dictionary generated, 50k-row query plans | no partitioning/PITR |
| 04 | Access security | **Verified** | security suite, cross-user + document matrix | tokens in sessionStorage; no MFA/CSP |
| 05 | Premium & eligibility engine | **Verified** | 23 pytest incl. boundaries, immutability, benchmark | – |
| 06 | Claims analytics | **Verified** | 11 pytest incl. benchmark; UI page | synthetic data; informational only |
| 07 | Claims workflow engine | **Verified** | claims + capstone suites; e2e | – |
| 08 | Integrations | **Mocked / sandbox** | webhook signature, retry, idempotency, duplicate-event tests | payment=sandbox, storage=mock, identity=mock, email/SMS=sandbox |
| 09 | Docker stack | **Partial / Not verified** | Dockerfiles + Compose written; **non-Docker stack verified** | Docker not installed → never built or run |
| 10 | Git change governance | **Partial** | CODEOWNERS, PR/issue templates, hooks, rule-lock test (runs), branch-protection script | no GitHub remote: protection/reviews/tags not enforced or demonstrated |
| 11 | CI/CD | **Not verified** | `ci.yml`, `release.yml` (YAML valid) | never executed; staging/production unproven |
| 12 | Claims & policy testing | **Verified** | expiry, boundaries, duplicates, concurrency, idempotency, document authz | no load test |
| 13 | API documentation | **Verified** (Postman: generated, not executed) | OpenAPI generated + contract test; webhook contract | Postman collection not run in Postman/newman |
| 14 | Deployment | **Not done** (partial: backup/restore drill verified locally) | `backup-restore-drill.txt` | no cloud VM, DNS, HTTPS, monitoring stack |
| 15 | Incident simulation | **Verified** | 6 RCAs; 3 real defects reproduced by failing tests then fixed; timezone defect; 2 simulations | no evaluator-introduced failure run yet |

## 69. Capstone verification

| Requirement | Verified by |
|---|---|
| Only a valid workflow can approve | state table + `INVALID_TRANSITION` tests; decide-before-assessment refused |
| A claim cannot be approved twice | 4 concurrent approvals → 1 event/settlement; approve-vs-reject race; DB unique constraint |
| A claim cannot be paid twice | same-key ×5, different-key ×4, duplicate callback, re-keyed redelivery, partial unique index |
| Outside the effective period ⇒ not eligible | `[effective, expiration)` boundary tests at both ends |
| Coverage and exclusions checked | limit cap, exactly-at-limit, below-deductible, aggregate limit, excluded cause, cancelled policy window |
| Payment failure does not close the claim | declined → `Payment Failed`, settlement `failed`, retry with new key succeeds |
| Duplicate callbacks do not duplicate payouts | `applied` then `duplicate_ignored`; one `Paid` event; one successful attempt |
| Retries safe | timeout then same key → one attempt |
| Process restart | intent durable; resume with same key; lost webhook recovered by `sync-provider` |
| Missing evidence / unauthorized document | incident tests INC-3 / INC-4 + security matrix |
| Incorrect premium | pinned rule versions, `auditPremiums`, INC-2 |

When an evaluator introduces a failure the method is: reproduce with a failing test → inspect logs (`requestId` correlates API, Python and audit rows) and data (`claim_events`, `payment_attempts`, `webhook_events`, `/admin/integrity`) → find the root cause → fix → regression test → explain prevention (see RCAs).

## 70. Screenshots (real, captured by Playwright from the running app)

| | |
|---|---|
| ![Product catalog](../../evidence/assessment-01-frontend/product-catalog.png) | ![Quote generated](../../evidence/assessment-02-backend/quote-generated.png) |
| Public catalog (4 products from the API) | Quote with pinned rule version and premium breakdown |
| ![Claim closed timeline](../../evidence/assessment-07-claims-workflow/claim-closed-timeline.png) | ![Duplicate callback](../../evidence/capstone/duplicate-callback-single-payment.png) |
| Closed claim: evidence, assessment, settlement, full timeline | Duplicate provider callback → exactly one successful payment |
| ![Cross-user denial](../../evidence/assessment-04-security/cross-user-claim-denied.png) | ![Analytics](../../evidence/assessment-06-analytics/analytics-dashboard.png) |
| Another customer gets “Claim not found” | Informational analytics |

## 71. Demo video instructions

The recording is produced by `scripts/record-demo.mjs` (Playwright video of the real app with caption overlays, converted to MP4 by a bundled ffmpeg). To re-create: `scripts\start-local.ps1` → `node scripts/demo-prep.mjs` → `node scripts/make-evidence-viewer.mjs` → `node scripts/record-demo.mjs`. Output: `videos/final-demo/InsureCore_Project_Demo.mp4` (captions, no audio). Disclosure: the renewal scene uses a synthetic policy whose dates were shifted in the database by `demo-prep.mjs` because a fresh policy is outside the 60-day renewal window; the test-output scenes show real output files rendered in a viewer page, not live test runs.

## 72. Challenges and solutions

| Challenge | Solution |
|---|---|
| No usable PostgreSQL password, no Docker, no Redis | embedded PostgreSQL package for dev/test; Postgres-backed queue (and it improved atomicity) |
| Ports 3000/4000/8001/8002/8101/8102 already used by other projects (my first “health OK” checks were hitting *other* services) | moved to 3100/4100/8711/8712; verified identity of every listener before trusting a check |
| Exactly-once payout under timeouts and duplicate callbacks | intent-first transactions, one-active-attempt partial index, deterministic provider refs, event de-dup, sync-by-key |
| Avoiding docs drift | OpenAPI generated from the route registry + contract test; ER/dictionary generated from the schema |
| Bugs hiding in plain sight | reviewing my own code for “same input, two meanings” found INC-3/4/5; running the demo after midnight found INC-6; measuring 50k rows found the missing index |
| A coverage report that looked like 47 % | duplicate Windows path entries; fixed config → real 95 % statements |

## 73. Known limitations

No cloud deployment, HTTPS/DNS or GitHub-hosted CI/branch protection; Docker stack unrun; Redis unused; tokens in sessionStorage, no CSP/MFA; documents are base64-in-JSON with a 2 MB cap and no malware scanning; in-memory rate limiter; analytics export capped at 5,000 rows; no load test; no formal accessibility audit; only two endorsement types; no premium collection/refund accounting; no coverage editor in the admin UI; first-run Docker/CI fixes likely.

## 74. Mocked integrations

Payment provider (sandbox ledger), object storage (local private directory), identity verification (deterministic mock), email/SMS (sandbox, nothing is sent). None of these is presented as a production integration.

## 75. Future improvements

BFF with httpOnly cookies + CSP; S3/MinIO adapter with pre-signed upload and AV scanning; BullMQ/Redis workers and distributed rate limiting; `BUSINESS_TZ` setting; premium collection and refunds with accounting entries; OpenTelemetry traces and alerting; load tests; axe/Lighthouse in CI; coverage editor and rule-diff UI for underwriters; row-level security in PostgreSQL as a second authorization layer.

## 76. Interview preparation — what to be ready to show

| Journey | Code to open | Key point |
|---|---|---|
| Browser → DB: create quote | `QuoteForm.tsx` → `routes/quotes.ts` → `domain/pricing.ts` → `premiumClient.ts` → `engine.py` | validation in 3 places, premium never computed in the browser, rule version stored |
| Approve a claim | `routes/claims.ts` (decision) → `claims/stateMachine.ts` `transition()` → `claims/service.ts` `openSettlement` | row lock, idempotent replay, settlement `ON CONFLICT` |
| Pay | `routes/settlements.ts` `/pay` → `integrations/payments.ts` → webhook `processPaymentEvent` | tx1 / provider / tx2, partial unique index, signature |
| Authorization | `access.ts` + `route({perm})` in `http.ts` | predicates reused by list and detail; 404 vs 403 |
| Rules | `rules.py`, `rules_lock.py`, `rules.lock.json` | immutable versions |

**Sample live-change tasks** (and where): shorten the appeal window to 14 days (`config.claimAppealDays` + adjust `claims.test.ts` window test); add an exclusion `HAIL` for Home Plus (seed + `exclusions` row + test with an excluded-cause claim); add rule `2026.2` with coastal 1.35 (new `RuleSet`, `CURRENT`, `rules_lock --write`, new migration row, pytest expectation, changelog); let underwriters read claim *counts* (new permission row + report scope); add `Idempotency-Key` to cancel; make documents limit 5 MB (`MAX_UPLOAD_BYTES` + test); add a new claim state (edit TRANSITIONS and the table test).

## 77. 30-second explanation

“InsureCore is an insurance platform: customers get quotes priced by a Python rating engine with versioned rules, buy policies, file claims with evidence, and staff review, approve and pay them. The key guarantee is that a claim is never approved or paid twice — enforced by row locks, idempotency keys, database constraints and signed, de-duplicated payment callbacks — and every step is audited.”

## 78. Two-minute explanation

“A Next.js UI talks to an Express API; PostgreSQL is the system of record. A stateless FastAPI service does all premium and eligibility maths in Decimal under explicit rule versions; each quote and policy stores the version it was priced with, so old policies are never re-priced. Claims move through a 22-state machine implemented in one function that locks the claim row, validates the transition and role, and writes an immutable event. Approval re-checks eligibility — dates, coverage, exclusions, remaining limit — and evidence inside the same transaction and creates the single settlement, which a unique constraint guarantees. Payouts use an Idempotency-Key; intent is saved first, the sandbox provider is called outside locks, and a partial unique index allows only one in-flight payment. Webhooks are HMAC-signed, replay-limited and de-duplicated by event id. Access is role-based plus record-level: other people's records are simply ‘not found’. I tested this against a real database and a real browser, found and fixed six issues in incident drills, and I’m explicit about what is sandboxed and what I could not deploy or run — Docker, GitHub CI, a cloud host.”

## 79. Five-minute technical architecture explanation

1. **Boundaries** (§12): Express owns data and decisions; Python is a pure calculator; the browser is untrusted. No authoritative duplication.
2. **Money correctness** (§21, D-03): strings + NUMERIC + Decimal; half-open cover window; rounding half-up per line.
3. **State machine** (§30): table of allowed (from, to, roles); `transition()` is the only writer; “already there” = no-op without an event; invalid = 409.
4. **Concurrency** (ARCHITECTURE §5/§7): lock order settlement → claim → attempt; READ COMMITTED + explicit locks; provider calls never inside a lock.
5. **Idempotency**: keys on events and payment attempts; deterministic provider refs; replay returns the stored outcome.
6. **Failure handling**: timeout ⇒ unknown ⇒ same-key retry; lost webhook ⇒ sync by key; mismatch ⇒ refuse and flag; dead-letter jobs ⇒ admin requeue.
7. **Authorization**: permission table + SQL predicates; documents only for owner/agent/assigned officer; admin deliberately weak on claims.
8. **Verification**: real-DB tests, concurrency by parallel HTTP, browser e2e, incident drills, measured query plans.
9. **Honest gaps** (§73).

## 80. Technical interview questions and answers

**Why raw SQL instead of an ORM?** The domain relies on `FOR UPDATE`, partial unique indexes, `ON CONFLICT`, triggers and NUMERIC arithmetic; an ORM would hide the exact behaviour I need to reason about and test (D-01).

**How do you stop two staff approving the same claim?** `transition()` does `SELECT … FOR UPDATE` on the claim; the second request waits, then sees the decision and gets a 200 replay (same decision) or 409 (opposite decision). Even if the lock were bypassed, `UNIQUE(settlements.claim_id)` blocks a second settlement.

**What if the payment provider times out?** The outcome is unknown, so the attempt stays `initiated` and the claim `Payment Pending`. A retry with the *same* Idempotency-Key reuses the attempt; the provider ref is derived from the key so it returns the same payment. A new key is refused while one is in flight (partial unique index).

**How are duplicate webhooks handled?** Signature + timestamp first; then `INSERT … ON CONFLICT DO NOTHING` on (provider, event id); then state guards (already succeeded ⇒ no-op). A late success after a failure is recorded as an audited anomaly rather than silently applied.

**How do you avoid re-pricing old policies?** `rule_version` is stored on quote/policy/claim; rule sets are immutable (hash-locked, test fails on change); endorsements and claims pass the policy's version; renewals deliberately use the current one.

**Why 404 not 403 for others' records?** It does not confirm the record exists. Missing *permission* is still 403.

**How is the half-open window decided and tested?** `[effective, expiration)`: back-to-back terms never overlap. Tests hit the day before, first day, last covered day and the expiry day.

**Why is the job queue in PostgreSQL?** Jobs are enqueued in the business transaction (outbox). Redis would require dual writes. Trade-off: PG throughput ceiling; BullMQ is the scale-out path.

**What would you harden first for production?** httpOnly-cookie BFF + CSP, real object storage with AV scanning, managed TLS and DB, MFA for staff, alerting on `/admin/integrity`, and actually running the pipeline and restore drills on the target host.

**How do you know the docs match the code?** OpenAPI is generated from the same registry that enforces auth/validation, with a test that every route is documented; ER and dictionary are generated from the live schema.

**What did the incident drills teach you?** Preconditions must be re-validated inside every irreversible step (INC-3); authorize the object you actually query (INC-4); correlate external events with your own identifiers (INC-5); define one clock (INC-6).

## 81. Conclusion

InsureCore delivers a working, tested insurance platform whose central promise — exactly-once approval and payment with correct, versioned eligibility — is enforced at several independent layers and demonstrated with real concurrent tests, a real browser journey and incident drills. The parts that need infrastructure the author did not have (cloud hosting, GitHub, Docker) are written but explicitly marked unverified, and all external integrations are labelled sandbox or mock.
