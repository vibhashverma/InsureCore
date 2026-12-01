# Assessment Capstone — no duplicate approval or payment

**Status: Verified**  
Code/docs: `ARCHITECTURE.md §5`

## Checklist
- concurrent approvals ✔
- duplicate payout / callback ✔
- retry after timeout ✔
- restart / lost webhook ✔
- failed settlement ✔
- expiry / coverage / exclusions ✔

## Evidence inventory (real files; none fabricated)
- [capstone-duplicate-payment-tests.txt](capstone-duplicate-payment-tests.txt) — 2.5 KB
- [duplicate-callback-single-payment.png](duplicate-callback-single-payment.png) — 47.1 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
