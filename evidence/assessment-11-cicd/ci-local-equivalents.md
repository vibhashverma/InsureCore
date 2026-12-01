# CI jobs and the local run that stands in for them

**No GitHub Actions run exists** (the repository has no remote). Each CI job below has a local equivalent that WAS run; the real output is in the linked evidence file.

| CI job (`.github/workflows/ci.yml`) | Local equivalent that was run | Evidence |
|---|---|---|
| python-calculation-tests (premium-service, claims-analytics) | `python -m pytest -s` in each app | ../assessment-05-premium-engine/premium-engine-test-results.txt, ../assessment-06-analytics/analytics-test-results.txt |
| api-tests (real PostgreSQL + real FastAPI) | `npx vitest run` in apps/insurance-api | ../assessment-12-testing/full-api-suite-with-coverage.txt |
| web-tests (typecheck, unit, build) | `tsc --noEmit`, `vitest run`, `next build` | ../assessment-01-frontend/web-typecheck.txt, web-unit-tests.txt |
| e2e (Playwright on the full stack) | `npx playwright test` against `scripts/start-local.ps1` | ../assessment-01-frontend/e2e-run.txt |
| governance-checks (append-only migrations, rules-change, issue link) | rule immutability test; migration checksum enforced by `migrate()` on every run | ../assessment-10-git/rule-immutability-test.txt |
| security-scans (npm audit, pip-audit, gitleaks, CodeQL) | **not run locally** | — |
| docker-build (+ Trivy) | **not run** (Docker not installed) | — |
| release.yml (staging → approval → production) | **not run** | — |
