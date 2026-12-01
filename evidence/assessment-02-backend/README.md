# Assessment 02 Insurance backend APIs

**Status: Verified**  
Code/docs: `apps/insurance-api`

## Checklist
- quotes, policy issue, renewal, endorsement ✔
- claims, evidence, assessment, appeal, settlement ✔
- validation, authz, pagination, errors, request ids, idempotency ✔

## Evidence inventory (real files; none fabricated)
- [api-tests-quotes-policies-claims.txt](api-tests-quotes-policies-claims.txt) — 5.5 KB
- [policy-issued.png](policy-issued.png) — 62.1 KB
- [quote-generated.png](quote-generated.png) — 47.2 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
