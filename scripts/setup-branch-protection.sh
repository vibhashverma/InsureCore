#!/usr/bin/env bash
# Applies the protected-branch policy to a GitHub repo (Assessment 10). Requires: gh CLI authenticated with admin rights.
#   ./scripts/setup-branch-protection.sh OWNER/REPO
# NOT executed by the author: the project has no GitHub remote yet. Run it once the repository exists.
set -euo pipefail
REPO="${1:?usage: $0 OWNER/REPO}"
for BRANCH in main develop; do
  gh api -X PUT "repos/$REPO/branches/$BRANCH/protection" --input - <<JSON
{
  "required_status_checks": { "strict": true, "contexts": [
    "python-calculation-tests (premium-service)", "python-calculation-tests (claims-analytics)",
    "api-tests", "web-tests", "governance-checks", "security-scans", "docker-build" ] },
  "enforce_admins": true,
  "required_pull_request_reviews": { "required_approving_review_count": 1, "require_code_owner_reviews": true, "dismiss_stale_reviews": true },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
done
# production environment requires a manual approver:
echo "Next: Settings -> Environments -> production -> Required reviewers; staging -> no reviewers."
# release tags are protected from deletion/force-update:
gh api -X POST "repos/$REPO/rulesets" --input - <<JSON
{ "name": "protect-release-tags", "target": "tag", "enforcement": "active",
  "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
  "rules": [ { "type": "deletion" }, { "type": "update" }, { "type": "non_fast_forward" } ] }
JSON
