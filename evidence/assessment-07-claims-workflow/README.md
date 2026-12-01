# Assessment 07 Claims workflow engine

**Status: Verified**  
Code/docs: `apps/insurance-api/src/claims`

## Checklist
- submission → closure state machine ✔
- idempotent transitions ✔
- appeals with separation of duties ✔

## Evidence inventory (real files; none fabricated)
- [assessment-form.png](assessment-form.png) — 108.4 KB
- [claim-approved.png](claim-approved.png) — 117.1 KB
- [claim-closed-timeline.png](claim-closed-timeline.png) — 141.5 KB
- [claims-workflow-tests.txt](claims-workflow-tests.txt) — 5.0 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
