# InsureCore architecture

> Educational platform. Synthetic data only; payments, identity checks and messaging are **sandbox/mock** (see §8).

## 1. System context (containers)

```mermaid
flowchart LR
  B[Browser<br/>6 roles] -->|HTTPS| W[Next.js web :3100<br/>App Router, TanStack Query, zod]
  W -->|"/api/v1/* same-origin proxy"| A[Express API :4100<br/>business rules, authz, workflow]
  A -->|SQL, transactions| PG[(PostgreSQL<br/>system of record)]
  A -->|HTTP + timeout + retry<br/>pure calculations| P[FastAPI premium-service :8711<br/>Decimal rating & eligibility, rule versions]
  A -->|de-identified claim facts| N[FastAPI claims-analytics :8712<br/>informational only]
  WK[Worker process] -->|SKIP LOCKED queue in PG| PG
  A -.enqueue in same tx.-> PG
  A --> S1[Payment provider adapter<br/>SANDBOX]
  A --> S2[Object storage adapter<br/>MOCK local FS, private]
  A --> S3[Identity verification<br/>MOCK]
  WK --> S4[Email/SMS adapter<br/>SANDBOX]
  S1 -. signed webhook HMAC .-> A
```

Redis is **optional** and not used by the current code (DECISIONS D-05).

## 2. Service boundaries and data ownership

| Service | Owns | Does **not** own |
|---|---|---|
| **insurance-api** (Express) | Every PostgreSQL business table (users, sessions, products, coverages, quotes, policies, claims, documents metadata, settlements, payments, audit, jobs…). All authorization and state transitions. | Rating math (calls premium-service). |
| **premium-service** (FastAPI) | Rule **definitions** (`rules.py`, in Git, hash-locked) and the calculation code. Stateless. | Any stored quote/policy. The API stores the *result* and the `rule_version` used. |
| **claims-analytics** (FastAPI) | Nothing persistent. Receives a de-identified export (hashed claim ref, product, region, cause, amounts, timestamps — no names, descriptions or documents). | Decisions. Output is explicitly `informational: true, automated_decisions: false`. |
| **workers** | Nothing; executes jobs from the `jobs` table (documents integrity check, notification delivery, expiry sweepers). | |
| **web** | Nothing; presentation + client-side validation (never trusted). | |
| **Payment provider (sandbox)** | `sandbox_payments` (stands in for the provider's own ledger). | Our settlement/attempt records. |

No authoritative business data is duplicated: analytics receives copies **per request**, premium-service receives inputs **per request**.

## 3. Quote → policy flow

```mermaid
sequenceDiagram
  participant U as Policyholder / Agent
  participant W as Next.js
  participant A as Express API
  participant P as premium-service
  participant D as PostgreSQL
  U->>W: choose product, coverage, applicant, term
  W->>W: zod validation (UX only)
  W->>A: POST /api/v1/quotes (JWT)
  A->>A: authn + RBAC (quote:create) + agent-scope check
  A->>D: load product & coverages (authoritative limits, rates)
  A->>A: validate limits / deductibles / mandatory coverage (server-side)
  A->>P: POST /v1/quote (timeout 3s, 3 retries - pure & idempotent)
  P-->>A: eligibility + premium (Decimal strings) + rule_version
  A->>D: BEGIN; INSERT quote(rule_version pinned); history; audit; notification+job; COMMIT
  A-->>W: 201 quote
  U->>A: accept (quoted|approved) -> issue (idempotent, row-locked, UNIQUE(quote_id))
  A->>D: BEGIN; lock quote; INSERT policy + coverages + insured; COMMIT
```

Referred quotes (e.g. Health, elevated risk, >2 prior claims under rules 2026.1) wait for an **underwriter decision** before they can be accepted.

## 4. Claims state machine (explicit; anything else → 409 `INVALID_TRANSITION`)

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Submitted: claimant/agent
  Submitted --> Incomplete: system (evidence missing)
  Submitted --> PendingAssignment: system
  Incomplete --> PendingAssignment: system (evidence complete)
  PendingAssignment --> Assigned: officer
  Assigned --> Assigned: reassign
  Assigned --> UnderReview
  UnderReview --> AwaitingEvidence: officer
  AwaitingEvidence --> UnderReview: system (upload)
  UnderReview --> AssessmentPending
  AssessmentPending --> AssessmentComplete
  AssessmentComplete --> Approved
  AssessmentComplete --> Rejected
  Rejected --> AppealSubmitted: claimant (≤30 days)
  Rejected --> Closed
  AppealSubmitted --> AppealUnderReview: DIFFERENT officer
  AppealUnderReview --> AppealApproved
  AppealUnderReview --> AppealRejected
  AppealRejected --> Closed
  Approved --> SettlementPending: system (creates the ONE settlement)
  AppealApproved --> SettlementPending: system
  SettlementPending --> SettlementApproved: finance
  SettlementApproved --> PaymentPending: finance pays (Idempotency-Key)
  PaymentPending --> Paid: signed webhook
  PaymentPending --> PaymentFailed: decline / webhook
  PaymentFailed --> PaymentPending: retry, NEW key
  Paid --> ReconciliationPending: system
  ReconciliationPending --> Closed: finance reconciles vs provider
```
(Labels drop spaces for Mermaid; real names are e.g. `Pending Assignment`.) Implemented in [`claims/stateMachine.ts`](apps/insurance-api/src/claims/stateMachine.ts): one `transition()` function, one transition table.

## 5. Capstone: never approve or pay twice (defence in depth)

| Layer | Mechanism | Test |
|---|---|---|
| Request | `Idempotency-Key` stored on `claim_events` (unique per claim+key) and on `payment_attempts` (globally unique) | duplicate payout, retry after timeout |
| Workflow | `SELECT … FOR UPDATE` on the claim row inside `transition()`; re-requesting the state it is already in is a no-op **with no second event**; flipping a decided claim → 409 `CLAIM_ALREADY_DECIDED` | 4 concurrent approvals; approve vs reject race |
| Approval | eligibility **and** evidence re-checked at decision time (dates, coverage, exclusions, remaining limit, pinned rule version) | expiry/limit/exclusion/incident INC-3 tests |
| Database | `UNIQUE(settlements.claim_id)`; partial unique index `payment_one_active_idx` (one initiated/pending/succeeded attempt per settlement); `UNIQUE(webhook_events provider,event_id)`; `UNIQUE(payment_attempts.provider_ref)` | constraint tests; INC-1 simulation |
| Provider | deterministic provider reference derived from our idempotency key; provider call happens **outside** DB locks; unknown outcome ⇒ attempt stays `initiated`, **never** auto-retried with a new key | timeout test |
| Webhooks | HMAC-SHA256 over `t.body`, 5-minute tolerance, constant-time compare, event-id de-dup, amount check, late-success-after-failure flagged as anomaly | integration tests |
| Recovery | `POST /settlements/:id/sync-provider` (lost webhook), `GET /admin/integrity` (duplicate detector), job dead-letter + requeue | INC-5 |

Lock order is always **settlement → claim → attempt** in both `/pay` and webhook processing so they cannot deadlock; deadlocks/serialization failures are retried by `tx()`.

## 6. Authorization model

* **RBAC**: `roles`, `permissions`, `role_permissions` tables (loaded at start) → `route({perm})`.
* **Record level** ([`access.ts`](apps/insurance-api/src/access.ts)): SQL predicates reused by list **and** detail queries → other users' records return **404** (existence is not revealed).
* **Documents**: owner, owner's agent, or the **assigned** claims officer only; finance/underwriter/admin never; every attempt (incl. denials) logged to `document_access_log`.
* Separation of duties: appeal reviewer ≠ original decider; finance (not claims) releases money; admin cannot decide claims or read documents.
* Details: [docs/security/security-model.md](docs/security/security-model.md).

## 7. Transactions & concurrency decisions

| Operation | Boundary | Concurrency control |
|---|---|---|
| Quote create | 1 tx: quote + history + audit + notification outbox | none needed (new row) |
| Issue policy | 1 tx | `FOR UPDATE` on quote + `UNIQUE(policies.quote_id)` |
| Claim create | 1 tx | partial unique index (policy, coverage, cause, loss date) **where decision is not rejected** |
| Any claim transition | 1 tx = lock claim → validate → update → event → audit → outbox | row lock; version counter |
| Approve | same tx as transition: re-check eligibility → insert settlement (`ON CONFLICT DO NOTHING`) → `Settlement Pending` | row lock + UNIQUE |
| Payout | tx1 (intent) → provider call (no locks) → tx2 (result); webhook = its own tx | partial unique index; idempotency key |
| Endorsement / renewal | 1 tx each | `FOR UPDATE` policy; `UNIQUE(renewed_from)` |

Isolation is READ COMMITTED with **explicit row locks** (simple, predictable, no serialization retries in the hot path); `tx()` still retries `40001/40P01`.

## 8. Real vs sandbox vs mock

| Integration | Status | Notes |
|---|---|---|
| Payment provider | **SANDBOX** (in-repo, ledger in `sandbox_payments`) | Real contract features: idempotency, signed webhooks, retries, reconciliation. No real PSP is called. |
| Object storage | **MOCK** (private local directory behind an interface) | S3/MinIO adapter = same interface, not implemented. |
| Identity verification | **MOCK** (deterministic synthetic outcomes) | |
| Email/SMS | **SANDBOX** (rows in `notifications`, delivered by worker) | Nothing is actually sent. |
| Premium & analytics services | **REAL** (own processes, real HTTP) | |

## 9. Observability

Structured JSON logs with `requestId` (propagated to Python services via `x-request-id`), secret/PII redaction, `/health` (liveness), `/ready` (DB), `/metrics` (request counters/durations), graceful shutdown (SIGTERM → drain → close pool), audit trail (append-only by trigger), integrity endpoint.

## 10. Diagrams in this repo
* ER diagram (generated from the live schema): [`database/diagrams/er.mmd`](database/diagrams/er.mmd), data dictionary: [`docs/architecture/data-dictionary.md`](docs/architecture/data-dictionary.md).
* OpenAPI (generated from the route registry): [`docs/api/openapi.json`](docs/api/openapi.json), Postman: [`docs/api/postman_collection.json`](docs/api/postman_collection.json).
