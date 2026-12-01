# Assessment 08 Insurance integrations

**Status: Mocked / sandbox (implemented + tested as such)**  
Code/docs: `apps/insurance-api/src/integrations`

## Checklist
- payment SANDBOX ✔ signature/retry/idempotency/duplicate events
- object storage MOCK ✔
- identity MOCK ✔
- email/SMS SANDBOX ✔

## Evidence inventory (real files; none fabricated)
- [integration-tests.txt](integration-tests.txt) — 2.3 KB
- [payment-pending.png](payment-pending.png) — 64.8 KB
- [settlement-reconciled.png](settlement-reconciled.png) — 45.5 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
