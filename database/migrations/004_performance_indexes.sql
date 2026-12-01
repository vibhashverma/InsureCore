-- Found by measurement (scripts/db-perf.mjs, evidence/assessment-03-database): the most frequent query -- "my claims" for a
-- policyholder, plus the officer queue ordered by recency -- fell back to sequential scans at 50k claims.
-- Composite indexes also satisfy ORDER BY created_at DESC LIMIT n without a sort.
CREATE INDEX claims_claimant_created_idx ON claims (claimant_id, created_at DESC);
CREATE INDEX claims_status_created_idx   ON claims (status, created_at DESC);
CREATE INDEX claims_assignee_created_idx ON claims (assigned_to, created_at DESC) WHERE assigned_to IS NOT NULL;
-- the single-column indexes they supersede are dropped to keep write cost down
DROP INDEX claims_status_idx;
DROP INDEX claims_assignee_idx;
-- documents are always read by claim
CREATE INDEX documents_policy_idx ON documents (policy_id) WHERE policy_id IS NOT NULL;
