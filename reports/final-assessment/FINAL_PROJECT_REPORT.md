# InsureCore — Final project report (Project 12)

Date 2026-12-02 · all figures below come from real runs on the author's Windows 11 machine (see `evidence/`). Synthetic data only.

## 1. Overview
Digital insurance policy, underwriting and claims platform: quotes, products/coverage, policies, endorsements, renewals, claims, evidence, assessment, appeals, settlement and an immutable audit trail for six roles. Capstone: **a claim is never approved or paid twice**; eligibility is checked against dates, coverage, exclusions and the pinned rule version.

## 2. Architecture and stack
Next.js 15 (App Router, TS, Tailwind, TanStack Query, zod) → Express 4 API (raw SQL, zod, JWT+refresh) → PostgreSQL; FastAPI premium & eligibility engine (Decimal, versioned rules) and claims analytics; Postgres-backed worker queue. Details: [ARCHITECTURE.md](../../ARCHITECTURE.md), [DECISIONS.md](../../DECISIONS.md).

## 3. Status of the 15 assessments and capstone
Labels: Completed and verified · Mocked · Partially completed · Implemented but not verified · Not completed.

| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | **Completed and verified** |
| 02 | Backend APIs | **Completed and verified** |
| 03 | Database | **Completed and verified** |
| 04 | Access security | **Completed and verified** |
| 05 | Premium & eligibility engine | **Completed and verified** |
| 06 | Claims analytics | **Completed and verified** |
| 07 | Claims workflow engine | **Completed and verified** |
| 08 | Integrations | **Mocked** (sandbox/mock adapters; their contract behaviour is verified) |
| 09 | Docker stack | **Completed and verified** on the Azure VM (Redis profile not run) |
| 10 | Git change governance | **Partially completed** (local controls verified; GitHub enforcement not active) |
| 11 | CI/CD | **Implemented but not verified** (never executed; local equivalents + dependency scans run) |
| 12 | Claims & policy testing | **Completed and verified** |
| 13 | API documentation | **Completed and verified** (Postman generated, not executed) |
| 14 | Deployment | **Partially completed** (Azure VM, HTTPS, restricted DB, encrypted backups + restore drill; no off-host copy, alerting or staging) |
| 15 | Incident simulation | **Completed and verified** (6 investigations) |
| — | Capstone | **Completed and verified** |

## 4. Tests and results (all passing at the final run, `evidence/EVIDENCE_RUN_SUMMARY.md`: 23/23 PASS)
| Suite | Result |
|---|---|
| API / integration / security / capstone / incidents (Vitest + Supertest, real PostgreSQL + real FastAPI) | **90 passed**; coverage 95.4 % statements, 83.6 % branches |
| Premium & eligibility (pytest) | **23 passed**; benchmark 27.5 µs per premium |
| Claims analytics (pytest) | **11 passed**; 10k claims in ≈0.2 s |
| Frontend unit (Vitest + RTL) | **12 passed** |
| End-to-end (Playwright, real stack) | **12 passed** (5-role journey) |
| Static | `tsc` clean (api, web); ESLint clean; ruff check+format clean |
| Dependency scans (local) | `npm audit --omit=dev`: 2 findings (Next-bundled PostCSS) → **0 after override**; `pip-audit`: none; simple secret-pattern scan: only documented dev/synthetic values |
| Encrypted backup → restore drill | PASS (32 tables, tamper rejected, integrity queries clean, ≈5.5 s) |

Total automated tests: **148**.

## 5. Security verification
RBAC + record-level access, document authorization matrix, cross-user 404s, agent scope, admin boundary, settlement manipulation, webhook signature/replay/amount checks, log redaction, safe errors, append-only audit — all covered by `evidence/assessment-04-security/security-tests.txt`. Known gaps: sessionStorage tokens, no CSP/MFA, per-process rate limit, no malware scan, TLS unverified.

## 6. Incidents (docs/incidents)
INC-1 duplicate settlement (simulated) · INC-2 incorrect premium (simulated) · INC-3 approval with missing evidence (**real defect, fixed**) · INC-4 document-metadata leak via list endpoint (**real, fixed**) · INC-5 lost payment ack leaving claim stuck (**real, fixed**) · INC-6 UTC/local date skew rejecting valid quotes (**real, fixed**, found while recording the demo). Also found by measurement: missing claims indexes (11.6 ms → 0.3 ms at 50k rows, migration 004).

## 7. Build and setup
* Build: `next build` succeeds; `tsc` clean.
* Windows, no Docker (**verified**): `powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 -EmbeddedDb` (omit `-EmbeddedDb` if you run your own PostgreSQL). Stop: `scripts\stop-local.ps1`. Steps: [docs/deployment/local-setup-windows.md](../../docs/deployment/local-setup-windows.md).
* Docker (**run on the Azure VM**): `docker compose --profile prod up -d --build` — [docs/deployment/azure.md](../../docs/deployment/azure.md).

## 8. Access
| Item | Value |
|---|---|
| Web app | http://localhost:3100 |
| API base / OpenAPI | http://localhost:4100/api/v1 · `/api/v1/openapi.json` |
| Premium / analytics Swagger | http://localhost:8711/docs · http://localhost:8712/docs |
| Demo users (password `Demo#Pass2026`) | holder@, holder2@, holder3@, agent@, agent2@, uw@, claims@, claims2@, finance@, admin@ `insurecore.test` |
| Live/deployed URL | https://insurecore-c68646.koreacentral.cloudapp.azure.com (private demo password) |
| GitHub URL | https://github.com/vibhashverma/InsureCore |

Ports 3100/4100/8711/8712/5439 were chosen because other projects on the author's machine occupy 3000/4000/8001/8002/8101/8102.

## 9. Deliverable paths
| Deliverable | Path |
|---|---|
| Explanation PDF (29 pages, 84 sections, 3 rendered diagrams, TOC with page numbers) | `reports/project-explanation/InsureCore_Complete_Project_Explanation.pdf` (+ `.md` source) |
| Demo video (7 min 53 s, captions, no audio; real recorded app; slightly under the 8–15 min target) | `videos/final-demo/InsureCore_Project_Demo.mp4` |
| Evidence (15 assessment folders + capstone, each with README) | `evidence/` |
| OpenAPI / Postman | `docs/api/openapi.json`, `docs/api/postman_collection.json` |
| ER diagram, data dictionary | `database/diagrams/er.mmd`, `docs/architecture/data-dictionary.md` |
| Scorecard (evidence, no invented scores) | `reports/final-assessment/SELF_ASSESSMENT_SCORECARD.md` |
| Live-review preparation | `docs/project-explanation/live-review-playbook.md`, PDF §76–80 |

Video disclosure: renewal scene uses a synthetic policy whose dates were shifted in the DB by `scripts/demo-prep.mjs`; test-output scenes display real saved output files in a viewer page.

## 10. Real vs mocked integrations
Real: API, DB, premium engine, analytics, worker. **Sandbox**: payment provider, email/SMS. **Mock**: object storage, identity verification. Nothing is presented as a production integration; no real payments, identities or customer data.

## 11. Known limitations
Single-VM demo deployment without off-host backups, alerting or staging; branch protection and protected tags not applied; Trivy image scan failing; Redis not used; Postman collection not executed; no load test; no formal accessibility audit; security gaps in §5; only two endorsement types; no premium collection/refund accounting; coverage editor missing; video slightly under the suggested length and has no narration audio.

## 12. Deployment status and blockers
Deployed 2026-12-06 to Azure ([details](../../docs/deployment/azure.md)); 12/12 end-to-end tests pass against the live URL. **Update note:** sections 3 (rows 10, 11), 4 and 11 were written before the repository was pushed; CI has since run on GitHub with api, Python, web, secret-scan and e2e jobs passing and the Trivy image scan failing. The demo video and explanation PDF predate the deployment. Remaining: see [TODO.md](../../TODO.md). Also: replace CODEOWNERS placeholder teams; be able to explain and modify every component at the live review (AI-assisted build, learner remains responsible).
