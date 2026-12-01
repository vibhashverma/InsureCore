# InsureCore — Complete Project Explanation

_Project 12 · Digital Insurance Policy, Underwriting & Claims Management Platform · 2026-12-01_

> Sections 1 (cover) and 2 (table of contents) are the first pages of the PDF; sections 3–81 follow. Source of truth for status: PROJECT_STATUS.md.


# Part A — Problem, requirements and architecture

## 3. Executive summary

InsureCore is a working digital insurance platform built for the Project 12 assessment. Policyholders get quotes, buy and manage policies, file claims with evidence, track decisions, appeal rejections and see settlements; agents, underwriters, claims officers, finance officers and administrators operate the back office. It runs as a Next.js web app, an Express business API, two FastAPI services (premium & eligibility engine, claims analytics), a background worker and PostgreSQL.

The design centres on one rule from the brief: **a claim must never be approved or paid twice, and eligibility must be checked against effective dates, coverage, exclusions and documented business rules.** This is enforced in depth: idempotency keys, row-level locking in one state-machine function, database unique constraints, signed and de-duplicated payment webhooks, and eligibility/evidence re-checks inside the approval transaction.

What was verified on the author's machine: **148 automated tests pass** (90 API/integration, 23 premium-engine, 11 analytics, 12 frontend, 12 Playwright end-to-end), a full five-role journey runs through a real browser, an encrypted backup restores into a fresh database with integrity checks, and five incident investigations were carried out (three real defects found by review, reproduced with failing tests, then fixed).

What was **not** done and is stated plainly throughout: cloud deployment with HTTPS and DNS, any GitHub Actions run (the repository has no remote), branch-protection enforcement, and running the Docker stack (Docker is not installed on the machine). Payment, storage, identity and messaging integrations are sandbox/mock implementations.

## 4. Problem statement

Insurers must price risk consistently, issue policies that are legally unambiguous about *when* cover starts and ends, decide claims against those terms, and move money exactly once. Typical failure modes are: re-pricing old policies under new rules, approving a claim twice when two staff click at once, paying twice when a payment callback is delivered twice, losing money records when a provider times out, and exposing one customer's documents to another. The assignment asks for an end-to-end system, with synthetic data, that demonstrates engineering controls against exactly these failure modes.

## 5. Business objectives

1. Let customers self-serve quotes, policies, renewals, endorsements and claims with transparent, reproducible premiums.
2. Give each staff role only the data and actions it needs (least privilege, separation of duties).
3. Guarantee exactly-once approval and payout, with a full audit history.
4. Make every money-affecting rule explicit, versioned and reviewable.
5. Be operable: health checks, metrics, structured logs, recovery paths, backups.

## 6. Insurance domain overview

| Term | Meaning in InsureCore |
|---|---|
| Product | A sellable line (Auto Shield, Home Plus, Travel Lite, Health Basic) with coverages and exclusions |
| Coverage | A protection with a limit range, default deductible and a rate (e.g. Collision damage) |
| Deductible | Amount the insured bears before the insurer pays |
| Limit | Maximum the insurer pays for that coverage |
| Premium | Price for the term, calculated by the engine under a rule version |
| Quote → Policy | A priced offer; once accepted and issued it becomes a policy with an effective and expiration date |
| Endorsement | Mid-term change (limit change, add insured) with a premium adjustment |
| Renewal | New term after expiry, re-rated under the *current* rules |
| Claim | Request for payment for a loss; carries cause, loss date, amount, evidence |
| Exclusion | A cause that is never covered (e.g. racing, flood) |
| Underwriting referral | A quote the system will not auto-accept (always-referred product, elevated risk, too many prior claims) |
| Settlement | The single payout record for an approved claim |

## 7. User roles

| Role | Can do | Cannot do |
|---|---|---|
| Policyholder | own quotes/policies; renew, endorse, cancel; file claims; upload evidence; appeal; see settlements | see anyone else's records |
| Agent | the same for **assigned customers**; create quotes for them | customers outside their book |
| Underwriter | decide referred quotes and endorsements; read policies | see claims or documents |
| Claims officer | work the claims queue; review assigned claims; assess; approve/reject; decide appeals (not their own decisions) | release payments; read unassigned claims' documents |
| Finance officer | approve settlements; initiate sandbox payouts; reconcile | assess or decide claims; read claim narratives or documents |
| Administrator | users, roles view, products, audit, analytics, jobs | decide claims, release money, read documents, change own role |

## 8. Functional requirements (implemented)

* Product catalog, comparison, coverage details, anonymous estimate (eligibility questionnaire + premium).
* Quote creation (self or by agent), underwriting referral and decision, acceptance with expiry, idempotent policy issue.
* Renewals (60-day window), endorsements (limit change, add insured) with pinned-rule premium delta, cancellation.
* Claims: draft → submit → completeness check → assignment → review → assessment → decision → appeal → settlement → payout → reconciliation → closure; 22-state explicit machine.
* Evidence: validated uploads, per-cause checklist, versioning, private storage, access log.
* Notifications (email/SMS sandbox + in-app), identity verification (mock).
* Admin: users, products, rule version view, audit trail, analytics, job recovery, integrity checks.

## 9. Non-functional requirements and how they are met

| Area | Implementation |
|---|---|
| Security | server-side RBAC + record-level SQL predicates; zod validation everywhere; HMAC webhooks; refresh rotation; log redaction; no stack traces |
| Reliability | timeouts, bounded retries, idempotency keys, outbox queue, dead-letter + requeue, graceful shutdown, `sync-provider` recovery |
| Performance | pagination (≤100), composite indexes measured on 50k rows, no N+1 (joined list queries, batched detail queries) |
| Accessibility | semantic landmarks, labelled fields, `aria-invalid` + alert messages, skip link, keyboard-operable controls, responsive layout, loading/empty/error states |
| Maintainability | typed contracts, single `route()` registry, one state-machine function, generated docs, migrations with checksums |
| Observability | JSON logs + request ids across services, `/health` `/ready` `/metrics`, audit trail |
| Data integrity | constraints, transactions, immutable audit/event tables (triggers), backup/restore drill, integrity audit |

## 10. Architecture

See §11. Core principle: PostgreSQL is the system of record; Express owns every business table and all authorization; Python services are stateless calculators/analysers called over HTTP; the browser never decides anything that matters.

## 11. Architecture diagram

```mermaid
flowchart LR
  B[Browser<br/>6 roles] -->|HTTPS| W[Next.js web]
  W -->|same-origin /api/v1| A[Express API<br/>rules, authz, workflow]
  A -->|SQL tx| PG[(PostgreSQL)]
  A -->|HTTP, timeout, retry| P[FastAPI<br/>premium and eligibility]
  A -->|de-identified facts| N[FastAPI<br/>claims analytics]
  WK[Worker] -->|SKIP LOCKED queue| PG
  A --> S1[Payment SANDBOX]
  A --> S2[Object storage MOCK]
  A --> S3[Identity MOCK]
  WK --> S4[Email/SMS SANDBOX]
  S1 -. signed webhook .-> A
```

## 12. Service boundaries

| Service | Owns | Notes |
|---|---|---|
| insurance-api | all business tables, authorization, state transitions | the only writer to PostgreSQL (besides the sandbox provider's own ledger) |
| premium-service | rule definitions (Git), calculation code | stateless; the API stores results + `rule_version` |
| claims-analytics | nothing | receives a de-identified export per request |
| worker | nothing | executes `jobs` rows (document integrity, notifications, expiry sweepers) |
| web | nothing | presentation and client-side validation only |

## 13. Technology stack and reasons

| Choice | Reason |
|---|---|
| Next.js App Router + TypeScript + Tailwind | required stack; typed, responsive UI; same-origin proxy avoids CORS |
| TanStack Query + zod | caching/invalidation for server state; schema validation for forms (server re-validates) |
| Express + raw SQL (`pg`) | explicit control over locks, partial unique indexes, `ON CONFLICT`, NUMERIC (DECISIONS D-01) |
| FastAPI + Pydantic + Decimal | exact money math, auto-validated contracts, Swagger UI |
| PostgreSQL | transactions, constraints, partial indexes, `SKIP LOCKED`, triggers |
| Job queue in PostgreSQL | transactional outbox; Redis optional (D-05) |
| Vitest / Supertest / pytest / Playwright | fast real-DB API tests, Python unit tests, real-browser e2e |

## 14. Project structure

```
apps/web  apps/insurance-api  apps/premium-service  apps/claims-analytics  apps/workers
database/migrations  database/diagrams  docker/  .github/workflows  scripts/  simulator/incidents
docs/{architecture,api,security,testing,deployment,incidents,governance}   evidence/   reports/   videos/final-demo
```


# Part B — Data model, products, pricing and policy lifecycle

## 15. Database design

31 tables in six groups: **identity & access** (users, roles, permissions, role_permissions, user_sessions, audit_logs), **catalog** (products, coverages, exclusions, rule_versions), **quotes** (quotes, quote_status_history), **policies** (policies, policy_coverages, insured_parties, policy_status_history, endorsements), **claims** (claims, claim_events, assessments, appeals, documents, document_access_log, settlements, payment_attempts, webhook_events), **platform** (notifications, identity_verifications, idempotency_keys, jobs, sandbox_payments, schema_migrations).

Key design points:
* Money is `NUMERIC(14,2)`; dates of cover are `DATE` with `CHECK (expiration > effective)`.
* State is constrained with `CHECK` lists and changed only through transitions that write an immutable history row.
* Integrity rules live in the database: `UNIQUE(policies.quote_id)`, `UNIQUE(settlements.claim_id)`, a **partial unique index** allowing one in-flight/successful payment attempt per settlement, `UNIQUE(webhook_events.provider,event_id)`, `UNIQUE(payment_attempts.idempotency_key)`, a partial unique index on `(policy, coverage, cause, loss date)` for non-rejected claims.
* `audit_logs` and `claim_events` reject UPDATE/DELETE (and TRUNCATE) via triggers.
* Migrations are forward-only and checksummed (`schema_migrations`); a modified applied migration refuses to start.
* Indexes were chosen by measurement (§57): `claims(claimant_id, created_at DESC)`, `claims(status, created_at DESC)`, `claims(assigned_to, created_at DESC)`.

## 16. ER diagram (core)

```mermaid
erDiagram
  users ||--o{ quotes : customer
  users ||--o{ policies : holder
  products ||--o{ coverages : has
  products ||--o{ exclusions : has
  products ||--o{ quotes : priced
  rule_versions ||--o{ quotes : pinned
  quotes ||--|| policies : issues
  policies ||--o{ policy_coverages : includes
  coverages ||--o{ policy_coverages : selected
  policies ||--o{ insured_parties : covers
  policies ||--o{ endorsements : changes
  policies ||--o{ claims : subject
  claims ||--o{ claim_events : timeline
  claims ||--o{ documents : evidence
  claims ||--o{ assessments : assessed
  claims ||--o| appeals : appealed
  claims ||--|| settlements : pays
  settlements ||--o{ payment_attempts : attempts
  payment_attempts ||--o{ webhook_events : confirmed_by
```
The complete generated diagram (31 tables, 50 foreign keys) is in `database/diagrams/er.mmd`.

## 17. Data dictionary (excerpt)

| Table.column | Type | Meaning |
|---|---|---|
| quotes.premium | numeric(14,2) | premium computed by the engine for the term |
| quotes.rule_version | text FK | rule set used; never re-priced silently |
| quotes.breakdown | jsonb | per-coverage gross/discount/net and factors |
| policies.effective_date / expiration_date | date | cover window `[effective, expiration)` |
| claims.status | text | one of 22 workflow states |
| claims.eligibility | jsonb | engine result at submit/assessment/decision |
| claims.decision / decided_by | text / uuid | approve/reject and who decided |
| claim_events.idempotency_key | text | de-duplicates replayed transitions (unique per claim) |
| settlements.claim_id | uuid UNIQUE | at most one settlement per claim |
| payment_attempts.idempotency_key | text UNIQUE | one logical payout request |
| webhook_events(provider,event_id) | unique | duplicate callbacks ignored |
| documents.storage_key | text UNIQUE | random 192-bit key, never exposed |

Full generated dictionary: `docs/architecture/data-dictionary.md`.

## 18. Product catalog

| Product | Base | Ages | Underwriting | Coverages (limit range) | Exclusions |
|---|---|---|---|---|---|
| Auto Shield | 180.00 | 18–75 | automatic if eligible | Collision 5k–100k (required) · Theft & fire 5k–80k · Third-party liability 10k–500k | Racing, War |
| Home Plus | 120.00 | 18–75 | automatic | Building 50k–1M (required) · Contents 5k–200k | Flood, Wear & tear |
| Travel Lite | 25.00 | 18–75 | automatic | Trip cancellation 1k–25k (required) · Baggage 500–5k | War |
| Health Basic | 300.00 | 18–65 | **always referred** | Hospitalization 10k–300k (required) | Cosmetic |

## 19. Coverage model

A policy stores, per selected coverage, the **limit** and **deductible** agreed at issue (`policy_coverages`). Claims are matched against one coverage. The payable amount is `min(claimed − deductible, remaining limit)`, where remaining limit subtracts settlements already committed on that policy and coverage (aggregate limit). Exclusions apply product-wide or per coverage and block approval.

## 20. Quote workflow

Product → coverage selection (server validates limit range, deductible < limit, mandatory coverage, no duplicates) → applicant → engine eligibility → premium → quote (30-day validity). Outcomes: `quoted` (accept directly), `referred` (underwriter must approve/decline), or rejected with reasons. Accept → `accepted`; issue → policy. Expired quotes cannot be accepted. Quote creation, history, audit and notification commit in one transaction.

## 21. Premium calculation

`premium = max(min_premium, round_half_up( (base + Σ coverage_net) × age × region × claims_loading × days/365 , 2))` where `coverage_net = limit × rate × (1 − min(cap, deductible/limit × k))`.

**Worked example (real output, screenshot `evidence/assessment-02-backend/quote-generated.png`)** — Auto Shield, rules 2026.1, age 41, NORTH, 0 prior claims, Collision limit 20,000.00, deductible 500.00:
* gross = 20,000 × 0.02 = **400.00**; discount % = min(0.20, 500/20,000 × 0.6) = 1.5 % → **−6.00**; net **394.00**
* subtotal = 180.00 + 394.00 = 574.00; factors: age ×1.12, region ×1.00, claims ×1.00, term 365/365
* premium = 574.00 × 1.12 = **642.88**

All arithmetic uses Python `Decimal` with explicit cent quantization (ROUND_HALF_UP); there is no floating-point money anywhere (strings over the wire, NUMERIC in SQL, BigInt cents in TypeScript).

## 22. Eligibility engine

Ineligible (hard stop, reasons returned): age outside the product range (age is computed on the **term start**, so a 18th birthday on that day is eligible), term end not after start, term longer than the rule's maximum, start in the past, start too far ahead. Referred: product requires underwriting, prior claims above the rule's threshold, elevated risk class. Otherwise eligible. For claims, eligibility checks policy status, the half-open cover window, exclusions and remaining limit.

## 23. Versioned business rules

Rule sets (`2025.1` retired, `2026.1` current) are frozen dataclasses in `rules.py`. Every quote, policy and claim stores its `rule_version`; endorsement and claim calculations pass the **policy's** version, renewals use the **current** one. `rules.lock.json` holds a SHA-256 per published version and a unit test fails if one changes — so "editing history" is impossible without a new version, which CODEOWNERS must review.

## 24. Policy lifecycle

`active → (expired | cancelled)`; expiry is also computed from dates, so correctness never depends on a sweeper. Renewal creates a new policy (`renewed_from`, unique) with its own quote record. Every change writes `policy_status_history` and audit.

## 25. Policy issuance

`POST /quotes/:id/issue` locks the quote row, returns the existing policy if one exists (idempotent), refuses expired quotes and past start dates, inserts policy + coverages + insured party, marks the quote `issued`, and notifies — all in one transaction, backed by `UNIQUE(policies.quote_id)`. Five concurrent issue requests create exactly one policy (tested).

## 26. Renewals

Window opens 60 days before expiry. The engine re-rates with the **current** version; if the renewal would be referred or ineligible it is refused (“request a new quote”). Renewing twice returns the same renewal (unique index). The old policy keeps its rule version (tested).

## 27. Endorsements

`limit_change` and `add_insured`. For limit changes the API prices the policy **twice under its pinned rule version** (before/after), takes the difference and prorates it for the remaining term in SQL NUMERIC. An underwriter approves; approval applies the change and premium delta **exactly once** (replay-safe).

## 28. Policy cancellation

Holder/agent cancels with a reason (idempotent). Claims for losses **before** the cancellation date remain covered; losses after are not (the cover window ends at the cancellation date).


# Part C — Claims, evidence, settlement, analytics and access control

## 29. Claims workflow

Draft → Submitted → (Incomplete | Pending Assignment) → Assigned → Under Review → (Awaiting Evidence ↔ Under Review) → Assessment Pending → Assessment Complete → Approved | Rejected → (Appeal Submitted → Appeal Under Review → Appeal Approved | Appeal Rejected) → Settlement Pending → Settlement Approved → Payment Pending → Paid | Payment Failed → Reconciliation Pending → Closed.

## 30. Claims state machine

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Submitted
  Submitted --> Incomplete
  Submitted --> PendingAssignment
  Incomplete --> PendingAssignment
  PendingAssignment --> Assigned
  Assigned --> UnderReview
  UnderReview --> AwaitingEvidence
  AwaitingEvidence --> UnderReview
  UnderReview --> AssessmentComplete
  AssessmentComplete --> Approved
  AssessmentComplete --> Rejected
  Rejected --> AppealSubmitted
  AppealSubmitted --> AppealUnderReview
  AppealUnderReview --> AppealApproved
  AppealUnderReview --> AppealRejected
  Approved --> SettlementPending
  AppealApproved --> SettlementPending
  SettlementPending --> SettlementApproved
  SettlementApproved --> PaymentPending
  PaymentPending --> Paid
  PaymentPending --> PaymentFailed
  PaymentFailed --> PaymentPending
  Paid --> ReconciliationPending
  ReconciliationPending --> Closed
  Rejected --> Closed
  AppealRejected --> Closed
```
The table of 28 allowed transitions with the roles that may perform each lives in `claims/stateMachine.ts`. `transition()` is the **only** code path that changes `claims.status`: it locks the claim row, replays on a known idempotency key, treats “already in that state” as a no-op **without a second event**, rejects invalid moves with 409, checks the actor's role, updates, and appends an immutable `claim_events` row (actor, role, reason, rule version, request id, linked documents).

## 31. Completeness checks

Each cause has required evidence kinds (e.g. collision: police report, photos, repair estimate). `evidenceStatus()` counts non-rejected documents per kind. At submit: complete → Pending Assignment, else → Incomplete (with the missing list). Uploading the last missing item moves the claim forward automatically; uploading while Awaiting Evidence returns it to review. Completeness is re-checked at assessment **and at approval** (INC-3).

## 32. Evidence and document handling

Upload accepts PDF, PNG, JPEG, text; verifies the declared type against **magic bytes**; caps size at 2 MB; sanitizes the filename (no path separators); stores bytes under a random 192-bit key in private storage; records SHA-256, version (re-upload of the same kind creates v2; identical content is an idempotent no-op) and queues an integrity job that re-hashes and marks `processed` or `rejected`. Documents cannot be added once a claim is decided (CLAIM_LOCKED).

## 33. Claims assignment

Officers see the unassigned queue (and appeals awaiting review) plus claims assigned to them. Assigning (or reassigning by the current assignee) is idempotent. Only the assignee can review, assess, decide or close; everyone else gets 403/404.

## 34. Assessment

The officer records findings and a recommendation. The **covered amount is computed by the engine** (never typed) using the policy's pinned rules, and stored with the full calculation. Recommending approval of an ineligible claim (outside dates, excluded cause, limit exhausted) is refused (422).

## 35. Approval and rejection

Approval requires: latest assessment recommends approval, evidence complete, eligibility re-evaluated now, payable > 0. It sets `decision`, `approved_amount`, creates the **single settlement** (`ON CONFLICT DO NOTHING`) and moves to Settlement Pending — all in one transaction under the claim row lock. A duplicate approve returns 200 `replayed`; approve-vs-reject races yield 201 + 409 `CLAIM_ALREADY_DECIDED`.

## 36. Appeals

Only rejected claims, once per claim (unique), within 30 days of the rejection event. A **different** officer than the decider takes the appeal (separation of duties). Approval re-checks eligibility and opens the settlement; rejection leads to Closed.

## 37. Settlement

One settlement row per claim. Finance approves it (the amount is immutable through the API), then initiates payment. Statuses: pending → approved → payment_pending → paid → reconciled (or failed → retry).

## 38. Payment sandbox

A sandbox provider adapter (ledger in `sandbox_payments`) with deterministic references derived from our idempotency key, controllable failure modes (`ok|timeout|decline|error`) and a simulator that **signs and delivers** webhooks (optionally twice). **No real PSP is called; no real money moves.**

## 39. Duplicate payout prevention

1. `Idempotency-Key` is mandatory on pay; the same key replays the same attempt.
2. A partial unique index permits one initiated/pending/succeeded attempt per settlement, so a second key while one is in flight → 409 PAYMENT_IN_PROGRESS.
3. Intent is persisted in transaction 1, the provider is called **outside** any lock, and the result is persisted in transaction 2.
4. A timeout leaves the attempt `initiated` (outcome unknown); it is **not** retried with a new key — retry with the same key is safe because the provider ref is deterministic.
5. After a payment succeeded, any further pay request is a replay, never a second payment.

## 40. Payment reconciliation

Webhooks: HMAC-SHA256 over `t.body`, 5-minute tolerance, constant-time comparison, event-id de-duplication, amount check (409, nothing applied), late success after failure recorded as an audited **anomaly**. Finance reconciles by comparing provider state and amount with our records before the claim is closed; a mismatch refuses closure. `sync-provider` pulls provider state for lost webhooks (also by idempotency key when the ack was lost — INC-5).

## 41. Claims analytics

The FastAPI service receives a de-identified export (hashed claim reference, product, region, cause, amounts, timestamps) and returns volumes by status/product/region/cause/month, processing-time statistics (mean/median/p90 for submit→decision, decision→payment, submit→payment), open-claim bottlenecks by state and age, anomaly indicators and a per-product risk report. A 10,000-claim analysis takes ≈0.24 s.

## 42. Anomaly indicators

Robust (median/MAD) modified z-scores of claimed amount per product flag outliers (threshold 3.5), plus “instant approval” as a workflow smell. Every result carries `informational: true`, `automated_decisions: false` and a disclaimer; the UI labels them “for human review — not decisions”. Nothing in the platform consumes these indicators to approve, reject or price anything.

## 43. Role-based access

Permissions are rows in `role_permissions`; each route declares the permission it needs (403 when missing). The matrix is in `docs/security/security-model.md`.

## 44. Record-level authorization

SQL predicates in `access.ts` are used by both list and detail queries, so a record that is not yours yields **404** (its existence is not revealed): holder sees own; agent sees assigned customers'; officer sees queue + assigned; finance sees claims that have a settlement (without narrative); admin sees metadata. Tested for cross-user policy/claim/quote/document access, agent scope violations and every role boundary.

## 45. Document security

Owner, owner's agent and the **assigned** officer only; finance, underwriter and admin never. Downloads stream through an authorized endpoint with `attachment`, `nosniff`, `no-store`; every attempt including denials is logged (`document_access_log`); ids are UUIDs, storage keys are random and never returned; no public URL exists. INC-4 closed a metadata leak in the *list* endpoint.

## 46. Audit history

`audit_logs` (who, role, action, entity, detail, request id) and `claim_events` are append-only at the database level. Approvals record actor, role, request id and rule version. The admin UI filters the trail by action prefix.


# Part D — Engineering, testing, delivery and operations

## 47. FastAPI services

**premium-service** (`:8711`): `POST /v1/quote` (eligibility + premium with breakdown), `POST /v1/claims/calculate` (payable after deductible/limit/exclusions/dates), `GET /v1/rules[/{version}]`, `/health`, `/ready`. Pydantic v2 models validate money (`max_digits=14, decimal_places=2`), reject deductible ≥ limit, unknown rule versions (422). Responses serialize Decimals as strings. **claims-analytics** (`:8712`): `POST /v1/analyze`, `GET /v1/synthetic?n&seed` (deterministic demo/benchmark data). Both log JSON with the incoming `x-request-id`; unhandled errors return a generic 500.

## 48. Express APIs

`/api/v1` with ~66 endpoints. Each is declared once with `route(router, {method, path, perm, body, query, idempotencyKey}, handler)`, which performs authentication, permission check, zod validation, Idempotency-Key presence check, error mapping — and registers the OpenAPI entry. Responses: `{data, page?}`; errors: `{error:{code,message,details?,requestId}}`. Request ids are generated or echoed and propagate to the Python services.

## 49. Frontend

Next.js App Router, all pages client components behind a role-aware shell (sidebar per role, mobile menu, skip link). TanStack Query handles fetching/caching/invalidation (`useApi`, `useAction`); forms validate with zod and show errors next to fields (`aria-invalid`, `role="alert"`); every list has loading, empty and error states and pagination. Idempotency keys are generated per form instance so double-clicks cannot create two claims or two payments. The access token is attached by a fetch wrapper with automatic refresh-and-retry once on 401.

## 50. Database transactions

`tx()` wraps BEGIN/COMMIT, retries deadlocks/serialization failures, and always releases the connection. Business operations that must succeed or fail together (quote+history+audit+notification; issue; claim transition + event + audit; approval + settlement; webhook processing) are single transactions. External calls are never made while holding row locks. Isolation is READ COMMITTED with explicit `FOR UPDATE` (documented in ARCHITECTURE §7).

## 51. Redis / jobs

Jobs live in the `jobs` table: `INSERT … ON CONFLICT (dedupe_key) DO NOTHING` inside the business transaction (transactional outbox); the worker claims one with `FOR UPDATE SKIP LOCKED`, runs an **idempotent** handler, and on failure retries with exponential backoff up to `max_attempts` before marking it `failed` (dead-letter). Administrators list failed jobs and requeue them. A worker restart recovers `running` jobs older than 5 minutes. Redis was not available on the dev machine and would break the outbox atomicity, so it is **optional and unused** (Compose profile `scale`); BullMQ is the documented scale-out path.

## 52. Integrations

Adapters behind interfaces: `PaymentProvider` (sandbox), `ObjectStorage` (local private directory), identity provider (deterministic mock), messaging (sandbox sender used by the worker), `PremiumClient` (real HTTP). Cross-cutting: timeouts (`AbortSignal.timeout`), bounded retries with backoff for **safe** operations only (pure calculations, same-key provider calls), idempotency keys, HMAC-signed callbacks, provider-state reconciliation.

## 53. Mock vs real integrations

| Integration | Status |
|---|---|
| Payment provider | **SANDBOX** (in-repo ledger; real contract mechanics; no PSP) |
| Object storage | **MOCK** (private local directory) |
| Identity verification | **MOCK** (ids ending `-FAIL`/`-PEND` simulate failure/pending) |
| Email/SMS | **SANDBOX** (rows marked sent by the worker; nothing leaves the machine) |
| Premium engine, analytics | **REAL** services over HTTP |

## 54. Security

Authentication (bcrypt, lockout, rotating refresh with reuse detection, immediate revocation), authorization (RBAC + record-level), validation (zod, magic bytes, size caps), secrets hygiene (`.env.example`, production refuses default secrets, gitleaks in CI), safe logging (redaction), safe errors (no stack traces), headers, webhook signatures, append-only audit, sandbox switch. Known gaps are listed in `docs/security/security-model.md`: sessionStorage tokens, no CSP/MFA, per-process rate limiter, no malware scanning, TLS unverified on a public host.

## 55. Testing

Strategy and mapping to Assessment 12 are in `docs/testing/test-strategy.md`. API tests run against a real PostgreSQL schema recreated each run and the real FastAPI service. E2E drives Chromium through the real stack. Totals: 90 API + 23 premium + 11 analytics + 12 frontend + 12 e2e = **148 tests, all passing at the time of the evidence run**.

## 56. Concurrency testing

Real parallel HTTP requests against real locks: 4 simultaneous approvals (different keys) → 1 settlement, 1 `Approved` event, 1 audit row; approve-vs-reject → one 201 and one 409; 5 simultaneous payouts with one key → one attempt and one provider payment; 4 payouts with different keys → one 202, three 409 `PAYMENT_IN_PROGRESS`; 5 simultaneous policy issues → one policy; 3 simultaneous identical claim creations → one wins. Database-level checks insert the forbidden second row directly and expect a unique violation.

## 57. Performance benchmarks

* Premium engine: 20,000 calculations in 0.55 s (**27.5 µs each**; requirement <1 ms).
* Analytics: 10,000 synthetic claims analysed in **0.18–0.24 s** (limit 2 s).
* Query plans on 50,000 claims (`evidence/assessment-03-database/`): before adding composite indexes, “my claims” did a sequential scan (**10.0 ms**) and the queue took **11.6 ms**; after migration 004 they run in **0.23 ms** and **0.31 ms** (officer workload 1.05 → 0.11 ms). The gap was found by measurement, not guessed.
* No load test was run; claims of throughput are not made.

## 58. Docker

Dockerfiles (non-root, health checks, multi-stage Next standalone) and a Compose stack (postgres on an internal network with a named volume, optional Redis, one-shot migrate, api, worker, premium, analytics, web, optional Caddy HTTPS proxy, resource limits, graceful stop periods, `${VAR:?}` secret requirements) exist. **They have not been executed** — Docker is not installed on the author's machine — so image builds and `compose up` are unverified.

## 59. Windows local setup without Docker

`docs/deployment/local-setup-windows.md` and `scripts/start-local.ps1` start everything natively: Node 22, Python venv, PostgreSQL (installed or the bundled private instance on port 5439), migrations, seed, premium (8711), analytics (8712), API (4100), worker, web (3100). This is how all testing and the demo were run. Ports were moved off the common 3000/4000/8000 because other projects on the author's machine already used them.

## 60. Git collaboration

Conventional Commits, branch naming, PR template with review checklist, issue template, CODEOWNERS (rules, migrations, claims state machine, settlements, auth, pipelines), commit-msg hook, branch-protection script, release tags. Locally enforceable controls run (rule immutability test, migration checksum); GitHub-side enforcement is configured but **not active** (no remote).

## 61. CI/CD

`ci.yml`: Python calculation tests (matrix), API tests against a `postgres:16` service, web typecheck/tests/build, governance checks (append-only migrations, `rules-change` label + tests + changelog, issue reference, semantic title), security scans (npm audit, pip-audit, gitleaks, CodeQL), Playwright e2e on the full stack, Docker image builds + Trivy. `release.yml`: images to GHCR → automatic **staging** deploy on `main` → **production** on a `v*.*.*` tag behind the `production` environment's required reviewers, with a pre-deploy encrypted backup and post-deploy smoke test. YAML validated for syntax; **never executed** on GitHub.

## 62. API documentation

OpenAPI 3.1 is generated from the route registry and served at `/api/v1/openapi.json`; a contract test fails if a route is undocumented. A Postman collection (66 requests, 20 folders, token-capturing login and basic tests) is generated from it. Webhook contract and conventions: `docs/api/README.md`. FastAPI services expose Swagger UI at `/docs`.

## 63. Deployment

**Not deployed.** No cloud VM, domain or GitHub remote was available. `docs/deployment/deployment-plan.md` records the design (Caddy HTTPS, private DB network, encrypted backups, environment separation) and a first-deployment runbook, with each requirement marked designed vs verified.

## 64. Monitoring

Implemented: `/health`, `/ready`, `/metrics` (request counts and duration sums by route/status), JSON logs with request ids, audit trail, `GET /admin/integrity` (premium reproducibility + duplicate approval/payout detector), job dead-letter view, stale-payment-attempt warning job. Not implemented: log shipping, alert rules, dashboards.

## 65. Backup and restore

`scripts/backup-restore.mjs drill`: consistent snapshot → gzip → AES-256-GCM → tamper test → restore into an empty database → row counts for all 32 tables match → integrity queries (no duplicate settlements, every paid settlement has a successful attempt, every claim has a timeline, audit still immutable) → measured RTO ≈ 5.5 s for ~409 rows. Local synthetic data only; no off-host copy, WAL or file-storage restore.

## 66. Incident simulations

Five investigations (§67): INC-1 duplicate settlement and INC-2 incorrect premium are controlled simulations; INC-3 missing evidence, INC-4 unauthorized document metadata access and INC-5 lost payment acknowledgement were **real defects** in this codebase, found by review, reproduced with four failing tests (`before-fix-reproduction.txt`) and fixed (`after-fix-regression-tests.txt`, 8/8 pass).

## 67. Root cause analyses

| ID | Root cause | Fix | Prevention |
|---|---|---|---|
| INC-1 | invariant enforced only by check-then-act code | DB unique constraints + `ON CONFLICT` + row lock; detector + repair runbook | schema guard test, scheduled `/admin/integrity` |
| INC-2 | no independent check that stored premiums match pinned rules | `auditPremiums()` recompute under pinned version | immutable rule versions, pinned version everywhere |
| INC-3 | completeness treated as point-in-time check | re-check evidence inside the approval transaction | every irreversible step re-validates its preconditions |
| INC-4 | authorization checked one parameter, query used two | exactly-one-target schema; query derived from authorized target | “authorize the object you query” rule |
| INC-5 | webhook matched only by provider ref, unknown when the ack was lost | match by our idempotency key, adopt ref, sync by key | correlate with our identifiers; every in-flight state has a recovery path |

Full RCAs: `docs/incidents/INC-*.md`.


# Part E — Status, evidence, limitations and interview preparation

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
