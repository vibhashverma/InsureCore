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
