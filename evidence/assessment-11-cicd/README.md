# Assessment 11 Insurance CI/CD

**Status: Not verified**  
Code/docs: `.github/workflows`

## Checklist
- ci.yml + release.yml written, YAML syntax validated ✔
- any GitHub Actions run ✘ none (no remote)
- local equivalents of every CI test job run ✔ (see other evidence folders)

## Evidence inventory (real files; none fabricated)
- [ci-local-equivalents.md](ci-local-equivalents.md) — 1.4 KB
- [npm-audit-after-fix.txt](npm-audit-after-fix.txt) — 0.1 KB
- [npm-audit.txt](npm-audit.txt) — 1.1 KB
- [pip-audit.txt](pip-audit.txt) — 0.2 KB
- [secret-pattern-scan.txt](secret-pattern-scan.txt) — 1.8 KB
- [workflow-yaml-validation.txt](workflow-yaml-validation.txt) — 0.4 KB

How regenerated: `node scripts/collect-evidence.mjs` (test output) and `cd apps/web && npx playwright test` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).
