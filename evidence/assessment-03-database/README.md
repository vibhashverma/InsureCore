# Assessment 03 Insurance database

**Status: Verified**  
Code/docs: `database/`

## Checklist
- 31 tables, 50 FKs, constraints, partial unique indexes ✔
- immutable audit via triggers ✔
- migrations (checksummed) ✔
- indexes chosen by measurement (before/after plans) ✔

## Evidence inventory (real files; none fabricated)
- [query-plans-BEFORE-index.md](query-plans-BEFORE-index.md) — 6.8 KB
- [query-plans.md](query-plans.md) — 5.3 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
