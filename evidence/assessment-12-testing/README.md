# Assessment 12 Claims and policy testing

**Status: Verified**  
Code/docs: `apps/insurance-api/test`

## Checklist
- policy expiry ✔
- coverage boundaries ✔
- duplicate claims ✔
- concurrent approvals ✔
- payout idempotency ✔
- document authorization ✔
- coverage report ✔

## Evidence inventory (real files; none fabricated)
- [concurrent-approval-and-payout-idempotency-tests.txt](concurrent-approval-and-payout-idempotency-tests.txt) — 2.5 KB
- [duplicate-claim-tests.txt](duplicate-claim-tests.txt) — 1.1 KB
- [full-api-suite-with-coverage.txt](full-api-suite-with-coverage.txt) — 9.3 KB
- [policy-expiry-and-coverage-boundary-tests.txt](policy-expiry-and-coverage-boundary-tests.txt) — 1.5 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
