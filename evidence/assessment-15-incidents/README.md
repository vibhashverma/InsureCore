# Assessment 15 Insurance incident simulation

**Status: Verified**  
Code/docs: `docs/incidents`

## Checklist
- duplicate settlement ✔ (simulated)
- incorrect premium ✔ (simulated)
- missing evidence ✔ (real defect)
- unauthorized document access ✔ (real defect)
- failed claim workflow ✔ (real defect)
- timezone date skew ✔ (real defect, extra)

## Evidence inventory (real files; none fabricated)
- [INC-1-duplicate-settlement-simulation.txt](INC-1-duplicate-settlement-simulation.txt) — 0.6 KB
- [INC-6-timezone-before-fix.txt](INC-6-timezone-before-fix.txt) — 0.5 KB
- [after-fix-regression-tests.txt](after-fix-regression-tests.txt) — 2.5 KB
- [before-fix-reproduction.txt](before-fix-reproduction.txt) — 5.8 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
