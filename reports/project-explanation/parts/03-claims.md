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
