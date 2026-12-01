# Incident simulations (Assessment 15)

Six incident investigations (the five required classes + one found during the demo) were carried out end to end: **reproduce → inspect logs/data → root cause → fix → regression test → RCA → prevention → recovery**.

| ID | Incident | Origin | Reproduction evidence | Fix | Regression test |
|---|---|---|---|---|---|
| [INC-1](INC-1-duplicate-settlement.md) | Duplicate settlement | **Simulated** (safeguards deliberately removed in a throw-away DB) | `evidence/assessment-15-incidents/INC-1-duplicate-settlement-simulation.txt` | Constraints (already present) + detector + repair runbook | `incidents.test.ts` (INC-1) + `capstone.test.ts` |
| [INC-2](INC-2-incorrect-premium.md) | Incorrect premium | **Simulated** (premium / rule version tampered) | `incidents.test.ts` (INC-2) | `domain/premiumAudit.ts`, `GET /admin/integrity` | `incidents.test.ts` (INC-2) |
| [INC-3](INC-3-missing-evidence.md) | Approval with missing evidence | **Real defect** found by review of own code | `evidence/assessment-15-incidents/before-fix-reproduction.txt` | evidence re-check at decision | `incidents.test.ts` (INC-3) |
| [INC-4](INC-4-unauthorized-document-access.md) | Unauthorized document metadata access | **Real defect** (found by review) | same file | list endpoint accepts exactly one target | `incidents.test.ts` (INC-4) |
| [INC-6](INC-6-timezone-date-skew.md) | Valid quote rejected as "start in the past" (timezone skew) | **Real defect** found while recording the demo | `evidence/assessment-15-incidents/INC-6-timezone-before-fix.txt` | one business date (UTC) in browser, API, DB session, Python | `test_business_date_is_utc_not_server_local`, `incidents.test.ts` INC-6 |
| [INC-5](INC-5-failed-claim-workflow.md) | Failed claim workflow after lost provider ack | **Real defect** (found by review) | same file | match by idempotency key; adopt ref; `sync-provider` by key | `incidents.test.ts` (INC-5 ×2) |

Honesty note: INC-3/4/5 were genuine defects in this codebase, reproduced with failing tests **before** fixing (`before-fix-reproduction.txt` shows 4 failures) and then fixed (`after-fix-regression-tests.txt`: all pass). INC-6 was also a genuine defect, reproduced with a live request against the running services (output saved in `INC-6-timezone-before-fix.txt`); its regression tests were added with the fix. INC-1/2 are controlled simulations because the underlying safeguards already worked; they exercise detection and recovery. No evaluator-introduced failure has been run yet; the same method applies (see "Live review playbook" in `docs/project-explanation/`).
