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
