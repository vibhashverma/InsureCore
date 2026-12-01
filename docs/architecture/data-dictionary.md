# Data dictionary

_Generated from the live PostgreSQL schema by `scripts/gen-docs.mjs`._ Money columns are `numeric(14,2)`; dates of coverage are `date` (half-open window `[effective, expiration)`).

Tables: **31**. Service ownership: every business table is owned by **insurance-api**; the Python services are stateless and own no tables (premium-service owns rule *definitions* in Git; claims-analytics reads a de-identified export).

## appeals
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| claim_id | uuid | no | FK→claims |  |
| filed_by | uuid | no | FK→users |  |
| reason | text | no |  |  |
| status | text | no |  | 'submitted'::text |
| reviewer_id | uuid | yes | FK→users |  |
| outcome_reason | text | yes |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text, 'rejected'::text])))`

Indexes/constraints: `appeals_claim_id_key`

## assessments
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| claim_id | uuid | no | FK→claims |  |
| officer_id | uuid | no | FK→users |  |
| version | integer | no |  |  |
| summary | text | no |  |  |
| covered_amount | numeric(14,2) | no |  |  |
| calculation | jsonb | no |  |  |
| recommendation | text | no |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((covered_amount >= (0)::numeric))`; `CHECK ((recommendation = ANY (ARRAY['approve'::text, 'reject'::text])))`

Indexes/constraints: `assessments_claim_id_version_key`

## audit_logs
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('audit_logs_id_seq'::regclass) |
| at | timestamptz | no |  | now() |
| actor_id | uuid | yes |  |  |
| actor_role | text | yes |  |  |
| action | text | no |  |  |
| entity_type | text | no |  |  |
| entity_id | text | yes |  |  |
| detail | jsonb | no |  | '{}'::jsonb |
| request_id | text | yes |  |  |

Indexes/constraints: `audit_at_idx`, `audit_entity_idx`

## claim_events
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('claim_events_id_seq'::regclass) |
| claim_id | uuid | no | FK→claims |  |
| from_state | text | yes |  |  |
| to_state | text | no |  |  |
| actor_id | uuid | yes |  |  |
| actor_role | text | yes |  |  |
| reason | text | yes |  |  |
| idempotency_key | text | yes |  |  |
| document_ids | ARRAY | no |  | '{}'::uuid[] |
| rule_version | text | yes |  |  |
| request_id | text | yes |  |  |
| at | timestamptz | no |  | now() |

Indexes/constraints: `claim_events_claim_idx`, `claim_events_idem_idx`

## claims
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| number | text | no |  | ('C-'::text \|\| nextval('claim_seq'::re |
| policy_id | uuid | no | FK→policies |  |
| claimant_id | uuid | no | FK→users |  |
| coverage_id | uuid | no | FK→coverages |  |
| cause_code | text | no |  |  |
| loss_date | date | no |  |  |
| amount_claimed | numeric(14,2) | no |  |  |
| description | text | no |  |  |
| status | text | no |  |  |
| assigned_to | uuid | yes | FK→users |  |
| eligibility | jsonb | yes |  |  |
| rule_version | text | yes |  |  |
| decision | text | yes |  |  |
| decision_reason | text | yes |  |  |
| decided_by | uuid | yes | FK→users |  |
| approved_amount | numeric(14,2) | yes |  |  |
| submit_key | text | yes |  |  |
| version | integer | no |  | 1 |
| created_at | timestamptz | no |  | now() |
| updated_at | timestamptz | no |  | now() |

Checks: `CHECK ((decision = ANY (ARRAY['approved'::text, 'rejected'::text])))`; `CHECK ((amount_claimed > (0)::numeric))`; `CHECK (((approved_amount IS NULL) OR (approved_amount >= (0)::numeric)))`

Indexes/constraints: `claims_assignee_created_idx`, `claims_claimant_created_idx`, `claims_dedupe_idx`, `claims_number_key`, `claims_policy_idx`, `claims_status_created_idx`, `claims_submit_key_idx`

## coverages
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| product_id | uuid | no | FK→products |  |
| code | text | no |  |  |
| name | text | no |  |  |
| description | text | no |  |  |
| min_limit | numeric(14,2) | no |  |  |
| max_limit | numeric(14,2) | no |  |  |
| default_deductible | numeric(14,2) | no |  | 0 |
| rate | numeric(8,5) | no |  |  |
| mandatory | boolean | no |  | false |

Checks: `CHECK (((max_limit >= min_limit) AND (min_limit > (0)::numeric)))`

Indexes/constraints: `coverages_product_id_code_key`

## document_access_log
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('document_access_log_id_seq'::re |
| document_id | uuid | no | FK→documents |  |
| actor_id | uuid | yes |  |  |
| actor_role | text | yes |  |  |
| allowed | boolean | no |  |  |
| at | timestamptz | no |  | now() |
| request_id | text | yes |  |  |

## documents
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| owner_id | uuid | no | FK→users |  |
| claim_id | uuid | yes | FK→claims |  |
| policy_id | uuid | yes | FK→policies |  |
| kind | text | no |  |  |
| filename | text | no |  |  |
| content_type | text | no |  |  |
| size_bytes | integer | no |  |  |
| sha256 | text | no |  |  |
| storage_key | text | no |  |  |
| status | text | no |  | 'uploaded'::text |
| version | integer | no |  | 1 |
| supersedes | uuid | yes | FK→documents |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((size_bytes > 0))`; `CHECK ((status = ANY (ARRAY['uploaded'::text, 'processed'::text, 'rejected'::text])))`

Indexes/constraints: `documents_claim_idx`, `documents_policy_idx`, `documents_storage_key_key`

## endorsements
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| policy_id | uuid | no | FK→policies |  |
| type | text | no |  |  |
| change | jsonb | no |  |  |
| premium_delta | numeric(14,2) | no |  | 0 |
| status | text | no |  | 'requested'::text |
| requested_by | uuid | no | FK→users |  |
| decided_by | uuid | yes | FK→users |  |
| decision_reason | text | yes |  |  |
| effective_date | date | no |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'applied'::text])))`; `CHECK ((type = ANY (ARRAY['limit_change'::text, 'add_insured'::text, 'address_change'::text, 'deductible_change'::text])))`

Indexes/constraints: `endorsements_policy_idx`

## exclusions
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| product_id | uuid | no | FK→products |  |
| coverage_id | uuid | yes | FK→coverages |  |
| cause_code | text | no |  |  |
| description | text | no |  |  |

Indexes/constraints: `exclusions_product_id_coverage_id_cause_code_key`

## idempotency_keys
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| scope | text | no | PK |  |
| key | text | no | PK |  |
| request_hash | text | no |  |  |
| status_code | integer | yes |  |  |
| response | jsonb | yes |  |  |
| created_at | timestamptz | no |  | now() |

## identity_verifications
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| user_id | uuid | no | FK→users |  |
| provider_ref | text | yes |  |  |
| status | text | no |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['verified'::text, 'failed'::text, 'pending'::text])))`

## insured_parties
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| policy_id | uuid | no | FK→policies |  |
| full_name | text | no |  |  |
| date_of_birth | date | no |  |  |
| relationship | text | no |  | 'self'::text |
| national_id | text | yes |  |  |

Indexes/constraints: `insured_policy_idx`

## jobs
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('jobs_id_seq'::regclass) |
| type | text | no |  |  |
| payload | jsonb | no |  | '{}'::jsonb |
| status | text | no |  | 'queued'::text |
| attempts | integer | no |  | 0 |
| max_attempts | integer | no |  | 5 |
| run_at | timestamptz | no |  | now() |
| dedupe_key | text | yes |  |  |
| last_error | text | yes |  |  |
| created_at | timestamptz | no |  | now() |
| updated_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))`

Indexes/constraints: `jobs_dedupe_key_key`, `jobs_poll_idx`

## notifications
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('notifications_id_seq'::regclass |
| user_id | uuid | yes | FK→users |  |
| channel | text | no |  |  |
| subject | text | no |  |  |
| body | text | no |  |  |
| status | text | no |  | 'queued'::text |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text, 'inapp'::text])))`; `CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text])))`

Indexes/constraints: `notifications_user_idx`

## payment_attempts
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| settlement_id | uuid | no | FK→settlements |  |
| attempt_no | integer | no |  |  |
| idempotency_key | text | no |  |  |
| provider_ref | text | yes |  |  |
| amount | numeric(14,2) | no |  |  |
| status | text | no |  |  |
| error | text | yes |  |  |
| requested_by | uuid | yes | FK→users |  |
| created_at | timestamptz | no |  | now() |
| updated_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['initiated'::text, 'pending'::text, 'succeeded'::text, 'failed'::text])))`

Indexes/constraints: `payment_attempts_idempotency_key_key`, `payment_attempts_provider_ref_key`, `payment_attempts_settlement_id_attempt_no_key`, `payment_one_active_idx`

## permissions
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| code | text | no | PK |  |
| description | text | no |  |  |

## policies
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| number | text | no |  | ('P-'::text \|\| nextval('policy_seq'::r |
| quote_id | uuid | no | FK→quotes |  |
| product_id | uuid | no | FK→products |  |
| holder_id | uuid | no | FK→users |  |
| agent_id | uuid | yes | FK→users |  |
| status | text | no |  |  |
| effective_date | date | no |  |  |
| expiration_date | date | no |  |  |
| premium | numeric(14,2) | no |  |  |
| rule_version | text | no | FK→rule_versions |  |
| renewed_from | uuid | yes | FK→policies |  |
| cancelled_at | timestamptz | yes |  |  |
| cancel_reason | text | yes |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((expiration_date > effective_date))`; `CHECK ((status = ANY (ARRAY['active'::text, 'expired'::text, 'cancelled'::text])))`

Indexes/constraints: `policies_agent_idx`, `policies_holder_idx`, `policies_number_key`, `policies_one_renewal`, `policies_quote_id_key`

## policy_coverages
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| policy_id | uuid | no | PK |  |
| coverage_id | uuid | no | PK |  |
| limit_amount | numeric(14,2) | no |  |  |
| deductible | numeric(14,2) | no |  |  |

Checks: `CHECK ((limit_amount > (0)::numeric))`; `CHECK ((deductible >= (0)::numeric))`

## policy_status_history
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('policy_status_history_id_seq':: |
| policy_id | uuid | no | FK→policies |  |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_id | uuid | yes |  |  |
| reason | text | yes |  |  |
| at | timestamptz | no |  | now() |

## products
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| code | text | no |  |  |
| name | text | no |  |  |
| category | text | no |  |  |
| description | text | no |  |  |
| base_premium | numeric(14,2) | no |  |  |
| min_age | integer | no |  | 18 |
| max_age | integer | no |  | 75 |
| requires_underwriting | boolean | no |  | false |
| active | boolean | no |  | true |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((base_premium >= (0)::numeric))`

Indexes/constraints: `products_code_key`

## quote_status_history
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('quote_status_history_id_seq'::r |
| quote_id | uuid | no | FK→quotes |  |
| from_status | text | yes |  |  |
| to_status | text | no |  |  |
| actor_id | uuid | yes |  |  |
| reason | text | yes |  |  |
| at | timestamptz | no |  | now() |

## quotes
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| number | text | no |  | ('Q-'::text \|\| nextval('quote_seq'::re |
| product_id | uuid | no | FK→products |  |
| customer_id | uuid | no | FK→users |  |
| agent_id | uuid | yes | FK→users |  |
| status | text | no |  |  |
| applicant | jsonb | no |  |  |
| selections | jsonb | no |  |  |
| term_start | date | no |  |  |
| term_end | date | no |  |  |
| premium | numeric(14,2) | no |  |  |
| breakdown | jsonb | no |  |  |
| rule_version | text | no | FK→rule_versions |  |
| eligibility | jsonb | no |  |  |
| expires_at | timestamptz | no |  |  |
| uw_decision | text | yes |  |  |
| uw_reason | text | yes |  |  |
| uw_by | uuid | yes | FK→users |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['quoted'::text, 'accepted'::text, 'referred'::text, 'approved'::text, 'declined'::text, 'expired'::text, 'issued'::text])))`; `CHECK ((term_end > term_start))`; `CHECK ((premium >= (0)::numeric))`

Indexes/constraints: `quotes_agent_idx`, `quotes_customer_idx`, `quotes_number_key`, `quotes_status_idx`

## role_permissions
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| role | text | no | PK |  |
| permission | text | no | PK |  |

## roles
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| name | text | no | PK |  |
| description | text | no |  |  |

## rule_versions
Owner: insurance-api (definitions in premium-service)

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| version | text | no | PK |  |
| effective_from | date | no |  |  |
| status | text | no |  |  |
| notes | text | yes |  |  |
| approved_by | uuid | yes | FK→users |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'retired'::text])))`

## sandbox_payments
Owner: SANDBOX provider (external in real life)

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| ref | text | no | PK |  |
| idempotency_key | text | no |  |  |
| amount | numeric(14,2) | no |  |  |
| status | text | no |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))`

Indexes/constraints: `sandbox_payments_idempotency_key_key`

## settlements
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| claim_id | uuid | no | FK→claims |  |
| amount | numeric(14,2) | no |  |  |
| status | text | no |  | 'pending'::text |
| approved_by | uuid | yes | FK→users |  |
| paid_at | timestamptz | yes |  |  |
| reconciled_at | timestamptz | yes |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'payment_pending'::text, 'paid'::text, 'failed'::text, 'reconciled'::text])))`; `CHECK ((amount > (0)::numeric))`

Indexes/constraints: `settlements_claim_id_key`

## user_sessions
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| user_id | uuid | no | FK→users |  |
| refresh_hash | text | no |  |  |
| expires_at | timestamptz | no |  |  |
| revoked_at | timestamptz | yes |  |  |
| created_at | timestamptz | no |  | now() |

Indexes/constraints: `sessions_user_idx`, `user_sessions_refresh_hash_key`

## users
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | uuid | no | PK | gen_random_uuid() |
| email | text | no |  |  |
| password_hash | text | no |  |  |
| full_name | text | no |  |  |
| role | text | no | FK→roles |  |
| agent_id | uuid | yes | FK→users |  |
| phone | text | yes |  |  |
| region | text | yes |  |  |
| active | boolean | no |  | true |
| failed_logins | integer | no |  | 0 |
| locked_until | timestamptz | yes |  |  |
| created_at | timestamptz | no |  | now() |

Checks: `CHECK ((email = lower(email)))`

Indexes/constraints: `users_agent_idx`, `users_email_key`, `users_role_idx`

## webhook_events
Owner: insurance-api

| Column | Type | Null | Key | Default |
|---|---|---|---|---|
| id | bigint | no | PK | nextval('webhook_events_id_seq'::regclas |
| provider | text | no |  |  |
| event_id | text | no |  |  |
| event_type | text | no |  |  |
| payload | jsonb | no |  |  |
| processed_at | timestamptz | yes |  |  |
| received_at | timestamptz | no |  | now() |

Indexes/constraints: `webhook_events_provider_event_id_key`

