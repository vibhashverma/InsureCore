# Test strategy

Principle: **test against the real thing**. API tests use a real PostgreSQL (`insurecore_test`, schema reset every run) and a real FastAPI premium service (spawned by `globalSetup`). The only substituted parts are the labelled sandbox/mock integrations. E2E drives a real browser against the real running stack.

| Layer | Tooling | Count | What it proves |
|---|---|---|---|
| Calculation unit/API | pytest + FastAPI TestClient | 23 (premium) + 11 (analytics) | exact Decimal premiums, rounding, age/date boundaries, referral rules, claim payable/limit/deductible, rule immutability, validation errors, benchmark (<1 ms/premium; 10k-claim analysis 0.24 s) |
| Frontend unit/component | Vitest + React Testing Library + user-event | 12 | formatting, zod schemas, accessible Field/Button/ErrorBanner/Pager, no stack traces shown |
| API + integration | Vitest + Supertest + real PG | 90 in 7 files | auth/refresh/revocation, quote→policy→renew→endorse, full claim lifecycle, evidence, appeals (separation of duties), settlement, webhooks, jobs, OpenAPI contract, security, incidents |
| Concurrency | `Promise.all` of real HTTP requests against real locks | inside the above | 4–5 simultaneous approvals / payouts / issues / duplicate claims → exactly one effect |
| Failure paths | injected sandbox behaviours (`timeout`, `decline`, `error`), unreachable premium service, tampered webhooks, lost webhook | inside the above | safe errors, no false "paid", retries safe, recovery works |
| End-to-end | Playwright (Chromium) | 12 | 5 roles complete quote→policy→claim→assess→approve→pay→duplicate-callback→reconcile→closed through the UI; cross-user denial; mobile menu; validation/keyboard |
| Static | `tsc --noEmit` (api, web) | – | typed contracts |

## Mapping to Assessment 12 topics
| Topic | Test(s) |
|---|---|
| Policy expiry | `claims.test.ts › policy expiry boundary` (`[effective, expiration)`), pytest `test_policy_expiry_boundary`, `incidents` / sweeper test |
| Coverage boundaries | limit cap, exactly-at-limit, below-deductible, aggregate remaining limit, exclusions, cancelled-policy window |
| Duplicate claims | `claims.test.ts › duplicate claim` (sequential, idempotency-key replay, 3 concurrent) |
| Concurrent approvals | `capstone.test.ts` (4× approve, approve-vs-reject) |
| Payout idempotency | `capstone.test.ts` (same key ×5, different keys ×4, timeout retry, duplicate callback, restart/lost webhook, declined) |
| Document authorization | `security.test.ts` matrix + `incidents.test.ts › INC-4` |

## Running
See README. `scripts/collect-evidence.mjs` re-runs everything and stores outputs in `evidence/` (the files are real command output with timestamps and exit codes).

## Honest limits
* No load/soak test beyond micro-benchmarks and a 50k-row query-plan study.
* Axe/automated accessibility scanning not run; accessibility is covered by semantic markup, labelled controls, keyboard tests in RTL/Playwright, visible validation — not a formal WCAG audit.
* CI definition exists but has **never executed** (no GitHub remote); local runs are the evidence.
* Mutation testing and fuzzing not done.
