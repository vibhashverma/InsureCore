# Azure deployment (deployed and verified 2026-12-06)

**URL:** https://insurecore-c68646.koreacentral.cloudapp.azure.com — educational demo, synthetic data, payment/identity/messaging are sandbox/mock.

| Item | Value |
|---|---|
| Resource group / VM | `insurecore-rg` / `insurecore-vm` (Ubuntu 24.04, `Standard_B2ls_v2`, Korea Central, 64 GB StandardSSD, 4 GB swap) |
| Stack | `docker compose --profile prod` (postgres, premium, analytics, api, worker, web, Caddy) |
| TLS | Caddy automatic certificate; HTTP redirects to HTTPS; HSTS |
| Network | NSG allows only 80/443 inbound. **No SSH rule**; administration through `az vm run-command` |
| Database | on an internal Docker network, no published port |
| Secrets | generated on the VM into `/opt/insurecore/.env` (root only); never in git |
| Demo logins | `<role>@insurecore.test` with a private password (not the documented local default; not shown on the login page) |
| `SANDBOX_ENABLED` | **true** so the finance payment simulator works for the demo (finance role only). Set `false` if the sandbox controls are not wanted |
| Backups | nightly 20:30 UTC, GPG AES-256, 7 days, `scripts/azure/vm-backup.sh`; key `/etc/insurecore/backup.key` |

## Verification evidence
* `evidence/assessment-14-deployment/azure-https-verification.txt` — TLS valid, redirect, headers, default password rejected, ports 22/3100/4100/5432/8711 closed
* `evidence/assessment-14-deployment/azure-e2e-run.txt` and `azure-e2e/` — 12/12 Playwright tests against the live URL (earlier attempts failed on a test race and on 5 s waits too short for the network latency; both were test-side fixes, server logs showed correct results)
* `evidence/assessment-14-deployment/azure-backup-restore-drill.txt` — restore into a scratch database, counts match, tampered backup rejected
* `evidence/assessment-09-docker/azure-compose-ps.txt` — containers and health

## Operate
```bash
az vm run-command invoke -g insurecore-rg -n insurecore-vm --command-id RunShellScript --scripts "cd /opt/insurecore && docker compose --profile prod ps"
az vm deallocate -g insurecore-rg -n insurecore-vm   # stop compute charges (disk and public IP still bill)
az vm start      -g insurecore-rg -n insurecore-vm   # containers restart automatically
az group delete  -n insurecore-rg                    # remove everything, including data and backups
```

## Not done
Off-host backup copies, monitoring/alerting, a separate staging environment, pipeline-driven deployment (the GitHub release job stays gated off), managed database, key rotation. The backup key and backups share the VM's disk, so losing the VM loses both.

## Public demo account
`demo@insurecore.test` (policyholder only) is published in the README. Disable it with the admin account (Users page) if it is abused.
