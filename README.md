# InsureCore — digital insurance policy, underwriting & claims platform

**Project 12 · Insurance / Policy & Claims · educational, synthetic data only.**
Customers get quotes, buy and manage policies, file claims with evidence, track decisions, appeal and see settlements. Agents, underwriters, claims officers, finance officers and administrators run the back office. A claim can **never be approved or paid twice**.

> ⚠ Responsible use: all customers, policies, claims, documents and identities are synthetic. Payment, identity, messaging and storage integrations are **sandbox/mock** (see [ARCHITECTURE.md §8](ARCHITECTURE.md)). Not insurance, legal or compliance advice. Analytics are informational; humans decide.

| | |
|---|---|
| Frontend | Next.js 15 App Router · React 19 · TypeScript · Tailwind · TanStack Query · zod |
| Business API | Node 22 · Express 4 · raw SQL (`pg`) · zod · JWT + rotating refresh |
| Python services | FastAPI · Pydantic v2 · `Decimal` · pytest — **premium-service** (rating/eligibility), **claims-analytics** |
| Data | PostgreSQL (system of record), SQL migrations, Postgres-backed job queue (Redis optional) |
| Quality | Vitest · React Testing Library · Supertest · pytest · Playwright (real stack) |
| Delivery | Docker/Compose (deployed on Azure), GitHub Actions, CODEOWNERS |

## Live demo

**https://insurecore-c68646.koreacentral.cloudapp.azure.com** (single Azure VM; see [docs/deployment/azure.md](docs/deployment/azure.md))

| Demo ID | Password | Role |
|---|---|---|
| `demo@insurecore.test` | `Demo-el0rhoiz-2026` | Policyholder |

This account is public on purpose and has policyholder rights only: get quotes, buy policies, file claims with evidence and track them. Staff and admin logins use a private password. **Synthetic data only — do not enter real personal, medical or payment information.** The account is shared, so other visitors can see what you create with it, and five wrong passwords lock it for 15 minutes. The server may be stopped at times to save cost.

Status of every assessment: **[PROJECT_STATUS.md](PROJECT_STATUS.md)** · final report: [reports/final-assessment/FINAL_PROJECT_REPORT.md](reports/final-assessment/FINAL_PROJECT_REPORT.md).

## Quick start (Windows, no Docker) — verified
Prerequisites: Node 20+ (tested 22), Python 3.11+ (tested 3.13), Git. PostgreSQL **or** use the bundled private one (`-EmbeddedDb`).

```powershell
git clone <repo> InsureCore; cd InsureCore
npm install
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps\premium-service\requirements.txt -r apps\claims-analytics\requirements.txt
powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 -EmbeddedDb      # db + migrate + seed + 5 services
# open http://localhost:3100       stop: scripts\stop-local.ps1
```
Using your own PostgreSQL instead: create a database/user, set `DATABASE_URL` (see `.env.example`), omit `-EmbeddedDb`. Full manual steps: [docs/deployment/local-setup-windows.md](docs/deployment/local-setup-windows.md).

| Service | URL | Notes |
|---|---|---|
| Web | http://localhost:3100 | proxies `/api/v1/*` to the API |
| API | http://localhost:4100 | `/health` `/ready` `/metrics` `/api/v1/openapi.json` |
| premium-service | http://localhost:8711/docs | Swagger UI (FastAPI) |
| claims-analytics | http://localhost:8712/docs | |

Local demo users (password for all: `Demo#Pass2026`): `holder@` / `holder2@` / `holder3@`, `agent@` / `agent2@`, `uw@`, `claims@` / `claims2@`, `finance@`, `admin@` — all `@insurecore.test`.

## Commands
```text
npm run test -w @insurecore/insurance-api      # 90 API/integration/security/capstone tests (needs DB on :5439 + python venv)
cd apps/premium-service  && ..\..\.venv\Scripts\python -m pytest -s     # 23 tests + benchmark
cd apps/claims-analytics && ..\..\.venv\Scripts\python -m pytest -s     # 11 tests + benchmark
npm test -w @insurecore/web                    # 12 component/unit tests
cd apps/web && npx playwright test             # 12 e2e tests against the RUNNING stack
node scripts/collect-evidence.mjs              # re-run everything, store real output in evidence/
node scripts/backup-restore.mjs drill          # encrypted backup -> restore -> verify
node scripts/gen-docs.mjs                      # ER diagram, data dictionary, Postman (after: npm run openapi -w ...insurance-api)
```
Migrations: `npm run migrate -w @insurecore/insurance-api` (checksummed, forward-only). Seed: `npm run seed -w …`.

## Docker (run on the Azure VM; not on the author's Windows machine)
`cp .env.example .env` → set secrets → `docker compose up -d --build` (add `--profile prod` for the Caddy HTTPS proxy, `--profile scale` for Redis). See [docs/deployment/docker.md](docs/deployment/docker.md).

## Repository map
```
apps/web                 Next.js UI (all role portals)          apps/insurance-api   Express API (+ tests/, src/claims state machine)
apps/premium-service     FastAPI rating & eligibility           apps/claims-analytics FastAPI analytics
apps/workers             background worker entrypoint           database/            migrations, seeds, generated ER diagram
docker/ docker-compose.yml  images & stack                      .github/            CI, release, CODEOWNERS, PR template
scripts/                 start/stop, backup/restore, perf, evidence, docs generators      simulator/incidents/  controlled-failure scripts
docs/                    architecture, api, security, testing, deployment, incidents, governance, project-explanation
evidence/                REAL screenshots / test output per assessment      reports/    final report, explanation PDF
```
Deviations from the suggested structure (shared `packages/`, top-level `integrations/`) are explained in [DECISIONS.md](DECISIONS.md) — integrations live inside `apps/insurance-api/src/integrations/` because they share transactions and types with the API.
