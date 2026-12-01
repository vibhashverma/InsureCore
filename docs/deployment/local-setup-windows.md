# Local setup on Windows **without Docker** (verified on Windows 11, Node 22, Python 3.13)

## 1. Install prerequisites
| Tool | Version | Install |
|---|---|---|
| Node.js | 20 LTS or newer | https://nodejs.org (`node -v`, `npm -v`) |
| Python | 3.11+ | https://python.org – tick "Add to PATH" (`python --version`) |
| Git | any | https://git-scm.com |
| PostgreSQL | 15+ (optional) | https://www.postgresql.org/download/windows/ — **or** use the bundled embedded server |
| Redis | optional | not needed (job queue is in PostgreSQL); Memurai/WSL Redis only for future BullMQ work |

## 2. Dependencies
```powershell
npm install                                   # workspaces: web, insurance-api, workers (+ embedded-postgres)
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps\premium-service\requirements.txt -r apps\claims-analytics\requirements.txt
cd apps\web; npx playwright install chromium; cd ..\..     # only for e2e tests / screenshots
```

## 3. Database
**Option A – bundled (no password needed):** `node scripts\db-embedded.mjs` (keeps running; data in `.pgdata\`, port **5439**, user `insurecore`, password `insurecore_dev`, databases `insurecore` and `insurecore_test`).

**Option B – installed PostgreSQL:** in psql as a superuser
```sql
CREATE ROLE insurecore LOGIN PASSWORD 'choose-a-password';
CREATE DATABASE insurecore OWNER insurecore;
CREATE DATABASE insurecore_test OWNER insurecore;   -- for the test suite
```
then `setx DATABASE_URL "postgres://insurecore:choose-a-password@localhost:5432/insurecore"` (new terminal). For tests also edit the `DATABASE_URL` in `apps/insurance-api/vitest.config.ts`.

## 4. Environment
`copy .env.example .env` and edit. For local development every default works; **production refuses default secrets**. Ports used: web 3100, api 4100, premium 8711, analytics 8712, db 5439 — chosen because 3000/4000/8000/8001 were occupied on the author's machine.

## 5. Migrate and seed
```powershell
cd apps\insurance-api
npx tsx src/cli.ts migrate      # applies database\migrations\*.sql in order, checksummed
npx tsx src/cli.ts seed         # synthetic users + 4 products
```

## 6. Start each service (separate terminals) — or `scripts\start-local.ps1`
```powershell
cd apps\premium-service;  ..\..\.venv\Scripts\python -m uvicorn app.main:app --port 8711
cd apps\claims-analytics; ..\..\.venv\Scripts\python -m uvicorn app.main:app --port 8712
cd apps\insurance-api;    npx tsx src/server.ts            # migrates automatically unless AUTO_MIGRATE=false
cd apps\workers;          npx tsx src/index.ts             # documents, notifications, sweepers
cd apps\web;              npx next build; npx next start -p 3100     # or: npx next dev -p 3100
```
Check: `node scripts\health-check.mjs` → every line `OK`.

## 7. Tests
```powershell
npm run test -w @insurecore/insurance-api            # API/integration/security/capstone (starts its own premium service on :8011, resets insurecore_test)
cd apps\premium-service;  ..\..\.venv\Scripts\python -m pytest -s
cd apps\claims-analytics; ..\..\.venv\Scripts\python -m pytest -s
npm test -w @insurecore/web
cd apps\web; npx playwright test                      # needs the full stack from step 6
```

## Troubleshooting
* `EADDRINUSE` – another project uses the port; change `PORT` / `--port` and the matching `*_URL` variables.
* `client password must be a string` – `DATABASE_URL` missing a password.
* Web shows "Cannot reach the server" – API not running or `API_INTERNAL_URL` wrong (rebuild web after changing it: rewrites are baked at build).
