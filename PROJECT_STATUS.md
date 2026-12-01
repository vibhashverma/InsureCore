# Project status (honest)

Updated 2026-12-02. Labels: **Verified** (demonstrated with real output on this machine) · **Mocked** (implemented against a sandbox/mock) · **Partial** · **Not verified** (written, never executed) · **Not done**.

| # | Assessment | Status | Where to look |
|---|---|---|---|
| 01 | Insurance frontend | **Verified** | `apps/web`, `evidence/assessment-01-frontend` |
| 02 | Backend APIs | **Verified** | `apps/insurance-api`, `evidence/assessment-02-backend` |
| 03 | Database | **Verified** | `database/migrations`, `database/diagrams`, `evidence/assessment-03-database` |
| 04 | Access security | **Verified** | `docs/security`, `evidence/assessment-04-security` |
| 05 | Python premium & eligibility engine | **Verified** | `apps/premium-service`, `evidence/assessment-05-premium-engine` |
| 06 | FastAPI claims analytics | **Verified** | `apps/claims-analytics`, `evidence/assessment-06-analytics` |
| 07 | Claims workflow engine | **Verified** | `apps/insurance-api/src/claims`, `evidence/assessment-07-claims-workflow` |
| 08 | Integrations | **Mocked / sandbox** (tests verified) | `apps/insurance-api/src/integrations`, `evidence/assessment-08-integrations` |
| 09 | Docker insurance stack | **Partial · Not verified** (Docker not installed; non-Docker stack verified) | `docker/`, `docker-compose.yml`, `docs/deployment/docker.md` |
| 10 | Git change governance | **Partial** (config + local controls; GitHub enforcement not active) | `docs/governance`, `.github/` |
| 11 | CI/CD | **Not verified** (workflows written, never run) | `.github/workflows` |
| 12 | Claims & policy testing | **Verified** | `evidence/assessment-12-testing`, `docs/testing` |
| 13 | API documentation | **Verified** (Postman generated, not executed) | `docs/api` |
| 14 | Deployment | **Not done** (backup/restore drill verified locally only) | `docs/deployment`, `evidence/assessment-14-deployment` |
| 15 | Incident simulation | **Verified** (6 RCAs) | `docs/incidents`, `evidence/assessment-15-incidents` |
| — | Capstone (no double approve/pay; eligibility) | **Verified** | `evidence/capstone`, `ARCHITECTURE.md §5` |

## Deliverables
| Deliverable | Status |
|---|---|
| Application (web, API, 2 FastAPI services, worker, PostgreSQL) | Verified, runs via `scripts/start-local.ps1` |
| Redis | **Not used** (optional profile only) |
| Tests | see `evidence/EVIDENCE_RUN_SUMMARY.md` and `reports/final-assessment/FINAL_PROJECT_REPORT.md` |
| OpenAPI + Postman | generated; OpenAPI contract-tested; Postman not executed |
| Architecture / ER / data-flow diagrams | Mermaid in `ARCHITECTURE.md`; ER generated from schema |
| Demo video | `videos/final-demo/InsureCore_Project_Demo.mp4` (captioned screen recording of the real app, no audio) |
| Explanation PDF | `reports/project-explanation/InsureCore_Complete_Project_Explanation.pdf` |
| Live HTTPS deployment | **Not done** |
| GitHub repository / CI run evidence | **None** (local git only) |

## Blockers needing the learner
GitHub repository (for CI, branch protection, tags), a cloud VM + domain (deployment, HTTPS), Docker (to verify images). See `TODO.md`.
