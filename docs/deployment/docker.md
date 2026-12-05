# Docker deployment

**Status: built and run on the Azure VM on 2026-12-06** ([azure.md](azure.md)); not run on the author's Windows machine, which has no Docker (the non-Docker setup is in [local-setup-windows.md](local-setup-windows.md)). The Redis `scale` profile has not been run.

## What is defined
| Service | Image / Dockerfile | Health check | Notes |
|---|---|---|---|
| postgres | `postgres:16-alpine` | `pg_isready` | named volume `pgdata`; **not published** to the host; on an `internal` network |
| redis (profile `scale`) | `redis:7-alpine` | `redis-cli ping` | AOF + 128 MB cap. **Unused by current code** |
| migrate | `docker/node.Dockerfile` | one-shot | `api`/`worker` wait for `service_completed_successfully` |
| api | `docker/node.Dockerfile` (APP=insurance-api) | `GET /health` | non-root, 512 MB limit, volume `documents` (private store), `stop_grace_period 15s` |
| worker | same (APP=workers) | – | graceful stop 20 s |
| premium / analytics | `docker/python.Dockerfile` | `GET /health` | non-root, slim image, 256 MB |
| web | `docker/web.Dockerfile` (Next standalone) | `GET /login` | only service published (3100) |
| proxy (profile `prod`) | `caddy:2-alpine` | – | automatic HTTPS for `DOMAIN`, HSTS |

## Secure configuration
Secrets come only from `.env` / the host environment (`${VAR:?must be set}` fails fast). No secrets in images or git. Containers run as non-root. `SANDBOX_ENABLED` defaults to `false` in Compose. The backend network is `internal: true`.

## Run
```bash
cp .env.example .env            # set POSTGRES_PASSWORD, JWT_SECRET, WEBHOOK_SECRET, INTERNAL_SERVICE_TOKEN (and SANDBOX_ENABLED=true for a demo)
docker compose up -d --build
docker compose ps               # all healthy
docker compose exec api node --import tsx src/cli.ts seed      # demo data (demo only!)
docker compose --profile prod up -d                            # HTTPS proxy (needs DOMAIN + DNS)
```
Graceful shutdown: `docker compose stop` → SIGTERM → API stops accepting, drains requests, closes the pool; worker finishes its current job (tested locally with SIGTERM handlers; container behaviour unverified).
