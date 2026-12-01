# Assessment 05 Python premium & eligibility engine

**Status: Verified**  
Code/docs: `apps/premium-service`

## Checklist
- Decimal, explicit precision ✔
- rule versions + immutability lock ✔
- boundary tests + benchmark ✔

## Evidence inventory (real files; none fabricated)
- [eligibility-boundary-tests.txt](eligibility-boundary-tests.txt) — 2.3 KB
- [premium-engine-test-results.txt](premium-engine-test-results.txt) — 2.7 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
