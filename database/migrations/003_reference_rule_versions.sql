-- Registry of rating/eligibility rule versions. Definitions live in apps/premium-service/app/rules.py (Git, code-owner reviewed).
-- A quote/policy stores the version it was priced with and is NEVER silently re-priced under a newer version.
INSERT INTO rule_versions(version, effective_from, status, notes) VALUES
 ('2025.1', '2025-01-01', 'retired',  'Original rating table.'),
 ('2026.1', '2026-01-01', 'approved', '2026 refresh: coastal loading up, tighter referral threshold.');
