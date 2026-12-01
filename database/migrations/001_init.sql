-- InsureCore schema v1. Synthetic data only. Money = NUMERIC(14,2). PostgreSQL is system of record.

-- ===== Identity & access =====
CREATE TABLE roles (name TEXT PRIMARY KEY, description TEXT NOT NULL);
CREATE TABLE permissions (code TEXT PRIMARY KEY, description TEXT NOT NULL);
CREATE TABLE role_permissions (
  role TEXT NOT NULL REFERENCES roles(name), permission TEXT NOT NULL REFERENCES permissions(code),
  PRIMARY KEY (role, permission));

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL REFERENCES roles(name),
  agent_id UUID REFERENCES users(id),          -- policyholder -> servicing agent
  phone TEXT, region TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_logins INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX users_role_idx ON users(role);
CREATE INDEX users_agent_idx ON users(agent_id);

CREATE TABLE user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  refresh_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX sessions_user_idx ON user_sessions(user_id);

-- Immutable audit log (UPDATE/DELETE blocked by trigger below)
CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id UUID, actor_role TEXT, action TEXT NOT NULL,
  entity_type TEXT NOT NULL, entity_id TEXT, detail JSONB NOT NULL DEFAULT '{}',
  request_id TEXT);
CREATE INDEX audit_entity_idx ON audit_logs(entity_type, entity_id);
CREATE INDEX audit_at_idx ON audit_logs(at DESC);
CREATE FUNCTION audit_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_immutable();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_immutable();

-- ===== Products & coverage =====
CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL,
  description TEXT NOT NULL, base_premium NUMERIC(14,2) NOT NULL CHECK (base_premium >= 0),
  min_age INT NOT NULL DEFAULT 18, max_age INT NOT NULL DEFAULT 75,
  requires_underwriting BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE coverages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id),
  code TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
  min_limit NUMERIC(14,2) NOT NULL, max_limit NUMERIC(14,2) NOT NULL,
  default_deductible NUMERIC(14,2) NOT NULL DEFAULT 0, rate NUMERIC(8,5) NOT NULL,
  mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (product_id, code), CHECK (max_limit >= min_limit AND min_limit > 0));

CREATE TABLE exclusions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id),
  coverage_id UUID REFERENCES coverages(id),   -- NULL = applies to whole product
  cause_code TEXT NOT NULL, description TEXT NOT NULL,
  UNIQUE (product_id, coverage_id, cause_code));

CREATE TABLE rule_versions (   -- registry; definitions live in premium-service (Git-reviewed)
  version TEXT PRIMARY KEY, effective_from DATE NOT NULL, status TEXT NOT NULL CHECK (status IN ('draft','approved','retired')),
  notes TEXT, approved_by UUID REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- ===== Quotes =====
CREATE SEQUENCE quote_seq START 1000; CREATE SEQUENCE policy_seq START 5000; CREATE SEQUENCE claim_seq START 9000;
CREATE TABLE quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number TEXT NOT NULL UNIQUE DEFAULT ('Q-' || nextval('quote_seq')),
  product_id UUID NOT NULL REFERENCES products(id),
  customer_id UUID NOT NULL REFERENCES users(id),
  agent_id UUID REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('quoted','accepted','referred','approved','declined','expired','issued')),
  applicant JSONB NOT NULL, selections JSONB NOT NULL,
  term_start DATE NOT NULL, term_end DATE NOT NULL,
  premium NUMERIC(14,2) NOT NULL CHECK (premium >= 0), breakdown JSONB NOT NULL,
  rule_version TEXT NOT NULL REFERENCES rule_versions(version),
  eligibility JSONB NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
  uw_decision TEXT, uw_reason TEXT, uw_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (term_end > term_start));
CREATE INDEX quotes_customer_idx ON quotes(customer_id, created_at DESC);
CREATE INDEX quotes_agent_idx ON quotes(agent_id);
CREATE INDEX quotes_status_idx ON quotes(status);
CREATE TABLE quote_status_history (
  id BIGSERIAL PRIMARY KEY, quote_id UUID NOT NULL REFERENCES quotes(id),
  from_status TEXT, to_status TEXT NOT NULL, actor_id UUID, reason TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now());

-- ===== Policies =====
CREATE TABLE policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number TEXT NOT NULL UNIQUE DEFAULT ('P-' || nextval('policy_seq')),
  quote_id UUID NOT NULL UNIQUE REFERENCES quotes(id),   -- a quote issues at most one policy
  product_id UUID NOT NULL REFERENCES products(id),
  holder_id UUID NOT NULL REFERENCES users(id), agent_id UUID REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('active','expired','cancelled')),
  effective_date DATE NOT NULL, expiration_date DATE NOT NULL,
  premium NUMERIC(14,2) NOT NULL, rule_version TEXT NOT NULL REFERENCES rule_versions(version),
  renewed_from UUID REFERENCES policies(id), cancelled_at TIMESTAMPTZ, cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expiration_date > effective_date));
CREATE INDEX policies_holder_idx ON policies(holder_id);
CREATE INDEX policies_agent_idx ON policies(agent_id);
CREATE UNIQUE INDEX policies_one_renewal ON policies(renewed_from) WHERE renewed_from IS NOT NULL;
CREATE TABLE policy_coverages (
  policy_id UUID NOT NULL REFERENCES policies(id), coverage_id UUID NOT NULL REFERENCES coverages(id),
  limit_amount NUMERIC(14,2) NOT NULL CHECK (limit_amount > 0), deductible NUMERIC(14,2) NOT NULL CHECK (deductible >= 0),
  PRIMARY KEY (policy_id, coverage_id));
CREATE TABLE insured_parties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), policy_id UUID NOT NULL REFERENCES policies(id),
  full_name TEXT NOT NULL, date_of_birth DATE NOT NULL, relationship TEXT NOT NULL DEFAULT 'self',
  national_id TEXT);                                   -- synthetic; masked in API for non-owners
CREATE INDEX insured_policy_idx ON insured_parties(policy_id);
CREATE TABLE policy_status_history (
  id BIGSERIAL PRIMARY KEY, policy_id UUID NOT NULL REFERENCES policies(id),
  from_status TEXT, to_status TEXT NOT NULL, actor_id UUID, reason TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE endorsements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), policy_id UUID NOT NULL REFERENCES policies(id),
  type TEXT NOT NULL CHECK (type IN ('limit_change','add_insured','address_change','deductible_change')),
  change JSONB NOT NULL, premium_delta NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('requested','approved','rejected','applied')) DEFAULT 'requested',
  requested_by UUID NOT NULL REFERENCES users(id), decided_by UUID REFERENCES users(id), decision_reason TEXT,
  effective_date DATE NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX endorsements_policy_idx ON endorsements(policy_id);

-- ===== Documents =====
CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id),
  claim_id UUID, policy_id UUID REFERENCES policies(id),
  kind TEXT NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL,
  size_bytes INT NOT NULL CHECK (size_bytes > 0), sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,                    -- random; never exposed
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','processed','rejected')),
  version INT NOT NULL DEFAULT 1, supersedes UUID REFERENCES documents(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX documents_claim_idx ON documents(claim_id);
CREATE TABLE document_access_log (
  id BIGSERIAL PRIMARY KEY, document_id UUID NOT NULL REFERENCES documents(id), actor_id UUID, actor_role TEXT,
  allowed BOOLEAN NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now(), request_id TEXT);

-- ===== Claims =====
CREATE TABLE claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number TEXT NOT NULL UNIQUE DEFAULT ('C-' || nextval('claim_seq')),
  policy_id UUID NOT NULL REFERENCES policies(id), claimant_id UUID NOT NULL REFERENCES users(id),
  coverage_id UUID NOT NULL REFERENCES coverages(id),
  cause_code TEXT NOT NULL, loss_date DATE NOT NULL,
  amount_claimed NUMERIC(14,2) NOT NULL CHECK (amount_claimed > 0), description TEXT NOT NULL,
  status TEXT NOT NULL, assigned_to UUID REFERENCES users(id),
  eligibility JSONB, rule_version TEXT,
  decision TEXT CHECK (decision IN ('approved','rejected')), decision_reason TEXT, decided_by UUID REFERENCES users(id),
  approved_amount NUMERIC(14,2) CHECK (approved_amount IS NULL OR approved_amount >= 0),
  submit_key TEXT, version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
-- duplicate-claim guard: same policy+coverage+cause+loss date may exist only once unless the earlier was rejected/closed-rejected
CREATE UNIQUE INDEX claims_dedupe_idx ON claims(policy_id, coverage_id, cause_code, loss_date)
  WHERE decision IS DISTINCT FROM 'rejected';
CREATE UNIQUE INDEX claims_submit_key_idx ON claims(claimant_id, submit_key) WHERE submit_key IS NOT NULL;
CREATE INDEX claims_status_idx ON claims(status);
CREATE INDEX claims_assignee_idx ON claims(assigned_to);
CREATE INDEX claims_policy_idx ON claims(policy_id);
ALTER TABLE documents ADD CONSTRAINT documents_claim_fk FOREIGN KEY (claim_id) REFERENCES claims(id);

CREATE TABLE claim_events (      -- immutable workflow history
  id BIGSERIAL PRIMARY KEY, claim_id UUID NOT NULL REFERENCES claims(id),
  from_state TEXT, to_state TEXT NOT NULL, actor_id UUID, actor_role TEXT, reason TEXT,
  idempotency_key TEXT, document_ids UUID[] NOT NULL DEFAULT '{}', rule_version TEXT, request_id TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE UNIQUE INDEX claim_events_idem_idx ON claim_events(claim_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX claim_events_claim_idx ON claim_events(claim_id, id);
CREATE TRIGGER claim_events_no_update BEFORE UPDATE OR DELETE ON claim_events FOR EACH ROW EXECUTE FUNCTION audit_immutable();

CREATE TABLE assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), claim_id UUID NOT NULL REFERENCES claims(id),
  officer_id UUID NOT NULL REFERENCES users(id), version INT NOT NULL,
  summary TEXT NOT NULL, covered_amount NUMERIC(14,2) NOT NULL CHECK (covered_amount >= 0),
  calculation JSONB NOT NULL, recommendation TEXT NOT NULL CHECK (recommendation IN ('approve','reject')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (claim_id, version));
CREATE TABLE appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), claim_id UUID NOT NULL UNIQUE REFERENCES claims(id), -- one appeal per claim
  filed_by UUID NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted','under_review','approved','rejected')) DEFAULT 'submitted',
  reviewer_id UUID REFERENCES users(id), outcome_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- ===== Settlement & payments =====
CREATE TABLE settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL UNIQUE REFERENCES claims(id),   -- at most ONE settlement per claim (capstone invariant)
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','payment_pending','paid','failed','reconciled')) DEFAULT 'pending',
  approved_by UUID REFERENCES users(id), paid_at TIMESTAMPTZ, reconciled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE payment_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), settlement_id UUID NOT NULL REFERENCES settlements(id),
  attempt_no INT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, provider_ref TEXT UNIQUE,
  amount NUMERIC(14,2) NOT NULL, status TEXT NOT NULL CHECK (status IN ('initiated','pending','succeeded','failed')),
  error TEXT, requested_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (settlement_id, attempt_no));
-- at most one in-flight-or-successful attempt per settlement => payout cannot be duplicated
CREATE UNIQUE INDEX payment_one_active_idx ON payment_attempts(settlement_id) WHERE status IN ('initiated','pending','succeeded');
CREATE TABLE webhook_events (
  id BIGSERIAL PRIMARY KEY, provider TEXT NOT NULL, event_id TEXT NOT NULL, event_type TEXT NOT NULL,
  payload JSONB NOT NULL, processed_at TIMESTAMPTZ, received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id));

-- ===== Integrations misc =====
CREATE TABLE notifications (
  id BIGSERIAL PRIMARY KEY, user_id UUID REFERENCES users(id), channel TEXT NOT NULL CHECK (channel IN ('email','sms','inapp')),
  subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE TABLE identity_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id),
  provider_ref TEXT, status TEXT NOT NULL CHECK (status IN ('verified','failed','pending')), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE idempotency_keys (
  scope TEXT NOT NULL, key TEXT NOT NULL, request_hash TEXT NOT NULL,
  status_code INT, response JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (scope, key));
CREATE TABLE jobs (   -- Postgres-backed queue (SKIP LOCKED); Redis/BullMQ optional, see DECISIONS.md
  id BIGSERIAL PRIMARY KEY, type TEXT NOT NULL, payload JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts INT NOT NULL DEFAULT 0, max_attempts INT NOT NULL DEFAULT 5, run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dedupe_key TEXT UNIQUE, last_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX jobs_poll_idx ON jobs(status, run_at);

-- ===== Seed reference data: roles & permissions =====
INSERT INTO roles VALUES
 ('policyholder','Customer'),('agent','Insurance agent'),('underwriter','Underwriter'),
 ('claims_officer','Claims officer'),('finance_officer','Finance officer'),('administrator','Administrator');
INSERT INTO permissions VALUES
 ('quote:create','Create quotes'),('quote:read','Read quotes'),('quote:decide','Underwriting decision'),
 ('policy:read','Read policies'),('policy:manage','Renew/endorse/cancel policies'),('endorsement:decide','Decide endorsements'),
 ('claim:submit','Submit claims'),('claim:read','Read claims'),('claim:review','Review/assess/decide claims'),('claim:assign','Assign claims'),
 ('appeal:file','File appeals'),('appeal:decide','Decide appeals'),
 ('document:upload','Upload documents'),('document:read','Download documents'),
 ('settlement:read','Read settlements'),('settlement:manage','Approve/pay/reconcile settlements'),
 ('product:manage','Manage products'),('user:manage','Manage users'),('audit:read','Read audit log'),('report:read','Reports/analytics'),('jobs:manage','Manage background jobs');
INSERT INTO role_permissions VALUES
 ('policyholder','quote:create'),('policyholder','quote:read'),('policyholder','policy:read'),('policyholder','policy:manage'),
 ('policyholder','claim:submit'),('policyholder','claim:read'),('policyholder','appeal:file'),('policyholder','document:upload'),
 ('policyholder','document:read'),('policyholder','settlement:read'),
 ('agent','quote:create'),('agent','quote:read'),('agent','policy:read'),('agent','policy:manage'),('agent','claim:submit'),
 ('agent','claim:read'),('agent','document:upload'),('agent','document:read'),('agent','report:read'),
 ('underwriter','quote:read'),('underwriter','quote:decide'),('underwriter','policy:read'),('underwriter','endorsement:decide'),('underwriter','report:read'),
 ('claims_officer','claim:read'),('claims_officer','claim:review'),('claims_officer','claim:assign'),('claims_officer','appeal:decide'),
 ('claims_officer','document:read'),('claims_officer','document:upload'),('claims_officer','report:read'),
 ('finance_officer','claim:read'),('finance_officer','settlement:read'),('finance_officer','settlement:manage'),('finance_officer','report:read'),
 ('administrator','user:manage'),('administrator','product:manage'),('administrator','audit:read'),('administrator','report:read'),
 ('administrator','jobs:manage'),('administrator','quote:read'),('administrator','policy:read'),('administrator','claim:read'),('administrator','settlement:read');
