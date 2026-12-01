# Assessment 14 Insurance deployment

**Status: Not done (local backup/restore drill verified)**  
Code/docs: `docs/deployment`

## Checklist
- HTTPS / DNS / cloud ✘ NOT DONE
- encrypted backup + restore drill ✔ (local)
- monitoring/alerts ✘ not done

## Evidence inventory (real files; none fabricated)
- [backup-restore-drill.txt](backup-restore-drill.txt) — 0.6 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
