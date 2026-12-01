# INC-2 — Incorrect premium (simulated)

**Severity:** high (customer harm / regulatory). **Origin:** simulation — stored premium altered (+17.35) and a policy's `rule_version` switched while its premium had been computed under another version.

## Reproduce
`incidents.test.ts › INC-2`: (a) `UPDATE policies SET premium = premium + 17.35` (b) `UPDATE policies SET rule_version='2025.1'` for a COASTAL policy priced under `2026.1` (coastal factor 1.30 vs 1.25).

## Inspect
`auditPremiums()` recomputes every policy through the Python engine **under the policy's pinned rule version** using the stored quote inputs, adds applied endorsement deltas, and compares in SQL `NUMERIC`:
```
{ policyId, number, stored: "…", expected: "…", difference: "17.35", ruleVersion: "2026.1" }
```
Logs correlate by `x-request-id` across API ↔ premium-service. Each quote stores the full `breakdown` (factors, per-coverage net) so the difference can be explained line by line.

## Root causes covered
1. Direct data change / faulty write bypassing the engine.
2. Wrong rule version applied (new rules used for an old policy, or vice versa).
3. (By design prevented) re-pricing at endorsement/claim time under the *current* version — endorsement and claim calculations pass `policy.rule_version`.

## Fix
`domain/premiumAudit.ts` + `GET /admin/integrity` (audit:read). Rule versions are immutable (`rules.lock.json` + `test_rules_immutable.py`), so "same version, different result" can only mean data tampering.

## Regression tests
`incidents.test.ts` INC-2 (2 tests); `test_engine.py` pins exact premiums (`1194.00`, `1265.64`) and version differences; `quotes-policies.test.ts` renewal/endorsement tests assert old policies keep their version.

## Prevention
Immutable versions, pinned version on every quote/policy/claim, CODEOWNERS on `rules.py`, scheduled integrity audit, premium shown with factors in UI.

## Recovery
For each mismatch: confirm cause from `audit_logs` (who/when), restore from the last good backup or correct via an audited admin adjustment + customer notification; never "fix" by editing rule versions.
