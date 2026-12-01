# Self-assessment scorecard (evidence, not scores)

The brief scores each assessment out of 100 (functional 30 · architecture 25 · code quality 15 · testing/error handling 15 · documentation/demonstration 15; 15 × 100 = 1,500). **Scores are assigned by the evaluator; none are invented here.** Below is, for every assessment, the evidence available for each dimension and the known weaknesses an evaluator should expect. Per the brief, a high total does not waive a critical security or data-integrity failure — no known open critical failure exists, but see "Open risks".

Legend: ● strong evidence · ◐ partial · ○ none.

| # | Assessment | Functional (30) | Architecture (25) | Code quality (15) | Testing & errors (15) | Docs & demo (15) | Main weakness |
|---|---|:-:|:-:|:-:|:-:|:-:|---|
| 01 | Frontend | ● real data, all 6 roles | ● | ● ESLint + ruff + tsc clean | ● 12 unit + 12 e2e | ● video + screenshots | no formal accessibility audit |
| 02 | Backend APIs | ● | ● | ● typed, one `route()` pattern | ● 90 tests, 95 % stmt cov | ● OpenAPI + Postman | Postman not executed |
| 03 | Database | ● | ● constraints, triggers, measured indexes | ● | ● | ● generated ER + dictionary | no partitioning / PITR |
| 04 | Access security | ● | ● | ● | ● matrix tests | ● security model doc | tokens in sessionStorage; no MFA/CSP |
| 05 | Premium engine | ● | ● versioned, hash-locked rules | ● | ● boundaries + benchmark | ● | – |
| 06 | Claims analytics | ● | ● | ● | ● | ● | synthetic data; modest statistics |
| 07 | Claims workflow | ● | ● single transition function | ● | ● | ● state diagram | – |
| 08 | Integrations | ◐ sandbox/mock only | ● adapters | ● | ● signature/retry/duplicate tests | ● mock vs real table | no real provider |
| 09 | Docker stack | ◐ not run | ◐ written to spec | ◐ | ○ no container test | ◐ | **never built or run**; non-Docker path verified |
| 10 | Git governance | ◐ | ◐ | ● | ◐ rule-lock test only | ● | **no GitHub remote**: protection/reviews/tags unproven |
| 11 | CI/CD | ○ never executed | ◐ designed | ◐ | ○ | ◐ local equivalents documented | **no CI run evidence** |
| 12 | Claims & policy testing | ● | ● | ● | ● concurrency by real parallel HTTP | ● | no load test |
| 13 | API documentation | ● | ● generated from code | ● | ● contract test | ● | – |
| 14 | Deployment | ○ not deployed | ◐ designed | – | ◐ backup/restore drill (local) | ◐ plan + runbook | **no HTTPS/DNS/cloud evidence** |
| 15 | Incident simulation | ● 6 investigations | ● | ● | ● fail-before / pass-after | ● RCAs | no evaluator-introduced failure yet |

## Open risks an evaluator should know
1. Assessments 09, 10 (GitHub side), 11 and 14 depend on infrastructure that was not available; they are documented and partly locally verified but **not demonstrated**.
2. All payment/identity/storage/messaging behaviour is sandbox/mock.
3. Security gaps listed in `docs/security/security-model.md` (sessionStorage tokens, no CSP/MFA, per-process rate limit).
4. Test evidence was produced on one Windows machine against an embedded PostgreSQL 19-dev build; production target PostgreSQL 16 is exercised only by the (unrun) CI definition.

## Acceptance-criteria checklist (applies to each assessment)
| Criterion | Status |
|---|---|
| Feature can be run from documented setup | ✔ `scripts/start-local.ps1` (verified) — except 09, 14 |
| Business behaviour enforced by backend, not only the UI | ✔ (tests call the API directly; UI is a client) |
| Automated tests pass and results included | ✔ `evidence/**/*.txt` — except 11 (no CI run) |
| Invalid input / failures handled with safe errors | ✔ (validation, no stack traces, 4xx/5xx mapping tested) |
| Learner can explain, demo, and change during review | prepared: `docs/project-explanation/`, PDF §76–80 |
