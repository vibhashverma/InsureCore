# Assessment 04 Insurance access security

**Status: Verified**  
Code/docs: `docs/security`

## Checklist
- RBAC + record-level access ✔
- document permissions ✔
- sensitive field handling ✔
- traceable approvals ✔

## Evidence inventory (real files; none fabricated)
- [cross-user-claim-denied.png](cross-user-claim-denied.png) — 20.9 KB
- [security-tests.txt](security-tests.txt) — 2.7 KB
- [unauthorized-document-tests.txt](unauthorized-document-tests.txt) — 1.8 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
