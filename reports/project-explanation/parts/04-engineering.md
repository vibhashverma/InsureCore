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
