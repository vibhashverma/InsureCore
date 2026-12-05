# Deployment plan (Assessment 14)

> **Update 2026-12-06: deployed to Azure — see [azure.md](azure.md).** The text below is the original pre-deployment plan; its status column is historical.

No cloud VM, domain, or GitHub repository was available to the author, so nothing was deployed and **no HTTPS/DNS evidence exists**. This document is the plan that the artifacts (Compose, Caddyfile, workflows) implement.

## Target
Single Linux VM (2 vCPU / 4 GB) + Docker Compose + Caddy, or any managed container service with managed PostgreSQL.

## Checklist (status)
| Requirement | Design | Status |
|---|---|---|
| HTTPS | Caddy automatic certificates for `DOMAIN`; HSTS | designed (Caddyfile), **unverified** |
| Reverse proxy | Caddy → web:3100; web proxies `/api/v1/*` privately | designed |
| Secure document storage | private volume, random keys, no public route; migrate to S3 with SSE + private bucket | local mock verified |
| Restricted DB access | internal compose network, no published port, per-service credentials; production: managed DB with IP allow-list | designed |
| Encrypted backups | `backup-restore.mjs` AES-256-GCM | **verified locally** |
| Restore drills | `drill` command | **verified locally** |
| Audit monitoring | append-only audit + `/admin/integrity`; alert on duplicates, failed jobs, stale payments | partially (no alerting stack) |
| Health checks/metrics | `/health` `/ready` `/metrics`, container HEALTHCHECKs | local verified |
| Environment separation | local / staging / production via env only (`environments.md`) | designed |
| Secrets management | GitHub environment secrets → host env; backup key in `/etc/insurecore/backup.key` (0400) | designed |

## First deployment runbook
1. Provision VM, install Docker, create DNS A record → VM IP, open 80/443 only.
2. `git clone`, create `.env` (strong secrets, `SANDBOX_ENABLED=false` **or** true for a demo host), `docker compose --profile prod up -d --build`.
3. Verify: `curl -I https://DOMAIN/login`, `scripts/health-check.mjs` (adapt URLs), run the Playwright suite against `E2E_BASE_URL=https://DOMAIN`.
4. Take the first encrypted backup and perform a restore drill before announcing.
5. Capture evidence (screenshots of the browser lock icon, `curl -vI` output, `docker compose ps`, restore drill) into `evidence/assessment-14-deployment/`.

## Monitoring (minimum)
Uptime check on `/ready`; log shipping of JSON logs; alerts on: 5xx rate, job `failed` count > 0, `integrity.duplicatePayouts` non-empty, stale payment attempts.
