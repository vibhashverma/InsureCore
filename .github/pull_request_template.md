## Summary
<!-- What and why. Title must follow Conventional Commits: feat|fix|docs|test|chore|refactor|perf|ci(scope): subject -->

Closes #<issue>

## Type
- [ ] Feature  - [ ] Bug fix  - [ ] Rating/eligibility **rule change** (label `rules-change`)  - [ ] DB migration  - [ ] Docs/CI

## Review checklist
- [ ] Tests added/updated (success, invalid input, authorization, failure path)
- [ ] `npm test` (API), `pytest` (Python), `npm test -w @insurecore/web` pass locally
- [ ] No secrets, no real personal/financial data (synthetic only)
- [ ] Authorization is enforced **server-side** (record-level where relevant)
- [ ] Money uses Decimal/NUMERIC/strings (never floats)
- [ ] Idempotency / concurrency considered for state changes
- [ ] OpenAPI is generated from routes (no manual spec edits); docs updated

### If this changes rating or eligibility rules
- [ ] A **new** rule version was added (existing versions are immutable; `rules.lock.json` updated by `python -m app.rules_lock --write`)
- [ ] Boundary tests + expected premiums reviewed by underwriting; `CHANGELOG.md` entry added
- [ ] Impact on already-issued policies stated (they keep their pinned version)

### If this adds a migration
- [ ] New file only (never edit an applied migration); forward-only; safe on a populated database
- [ ] Constraints/indexes justified; rollback/restore plan in the description
- [ ] Reviewed by a data owner (CODEOWNERS)
