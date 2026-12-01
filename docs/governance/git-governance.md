# Git change governance (Assessment 10)

## Branching & commits
* `main` = releasable, `develop` = integration (optional). Work on `feat/<issue>-slug`, `fix/<issue>-slug`, `rules/<issue>-slug`, `migration/<issue>-slug`.
* **Conventional Commits** (`feat(claims): …`) — checked locally by `scripts/hooks/commit-msg` (`git config core.hooksPath scripts/hooks`) and in CI on the PR title.
* Every PR references an issue (`Closes #n`) — CI rejects PRs without one (traceability).
* Squash-merge, linear history, no force-push to protected branches.

## Controls and where they are enforced
| Requirement | Mechanism | Enforced by | Status |
|---|---|---|---|
| Reviewed rating/eligibility changes | `CODEOWNERS` on `rules.py`, `rules.lock.json`, `engine.py`; CI requires label `rules-change` + test changes + `CHANGELOG.md`; **published versions are immutable** (`test_rules_immutable.py`) | branch protection (code-owner review) + CI + unit test | immutability test **runs locally ✔**; the rest is configured but **not active** (no GitHub remote) |
| Protected branches | `scripts/setup-branch-protection.sh` (required checks, 1 review, code owners, linear history, no force push, conversation resolution) | GitHub | script written; **not executed** |
| Migration review | CODEOWNERS `/database/migrations/`; CI job fails if an existing migration is modified/deleted/renamed; runtime checksum in `migrate()` refuses a changed applied migration | CI + app | runtime checksum **verified** (tests migrate on every run); CI rule unrun |
| Issue traceability | PR template + CI regex for `Closes #n`; issue template | CI | unrun |
| Release tags | `vMAJOR.MINOR.PATCH`; tag push triggers production workflow behind the `production` environment approval; tag-protection ruleset in the script; `CHANGELOG.md` | GitHub Actions | workflow written; **never run**; local tag `v1.0.0` created |
| Meaningful commit history | see `evidence/assessment-10-git/git-log.txt` | – | ✔ |

## How to change a rating rule (worked procedure)
1. Open an issue ("Coastal loading 1.30 → 1.35").
2. Branch `rules/42-coastal-1-35`. In `rules.py` **add** `"2026.2"` (copy of 2026.1 with the change) and set `CURRENT = "2026.2"`; never edit `2026.1`.
3. `python -m app.rules_lock --write` (refuses if a published hash changed); add boundary tests with expected premiums; add `rule_versions` row via a **new migration** (`005_rule_2026_2.sql`); changelog entry.
4. PR with label `rules-change` → CODEOWNERS (underwriting + engineering) approve → CI green → merge → release tag.
5. Existing policies keep `2026.1`; renewals re-rate under the new version (tested).

## Honesty
The project directory is a local Git repository with no remote. Branch protection, required reviews, GitHub Actions runs, environment approvals and tag protection have **not** been demonstrated on GitHub; only the configuration and the locally testable controls exist.
