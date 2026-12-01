# Changelog
All notable changes. Rating/eligibility rule changes MUST be listed here (enforced by CI when `rules.py` changes).

## [1.0.0] - 2026-12-01
### Added
- Premium & eligibility engine with rule versions `2025.1` (retired) and `2026.1` (current), Decimal arithmetic.
- Express API (quotes, policies, renewals, endorsements, claims state machine, evidence, assessment, appeals, settlement, sandbox payments, webhooks, audit).
- FastAPI claims analytics (informational only), background worker, Next.js portals for all six roles.
### Fixed (found during incident simulation, Assessment 15)
- INC-3: approval re-checks evidence completeness at decision time.
- INC-4: document listing authorizes exactly one target (claim or policy).
- INC-5: payments whose provider ack was lost are recoverable via idempotency-key matching and `sync-provider`.
### Rules
- `2026.1`: coastal loading 1.30, claim loading 6% (cap 30%), min premium 30.00, referral above 2 prior claims. (`2025.1` unchanged and locked.)
