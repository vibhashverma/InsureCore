# Security model

## Role → permission matrix (source of truth: `role_permissions` table; `GET /admin/permissions`)

| Permission | Policyholder | Agent | Underwriter | Claims officer | Finance | Admin |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| quote:create / quote:read | ✔ own | ✔ book | read all | – | – | read |
| quote:decide (underwriting) | – | – | ✔ | – | – | – |
| policy:read | ✔ own | ✔ book | ✔ all | – | – | ✔ |
| policy:manage (renew/cancel/endorse) | ✔ own | ✔ book | – | – | – | – |
| endorsement:decide | – | – | ✔ | – | – | – |
| claim:submit | ✔ | ✔ for customers | – | – | – | – |
| claim:read | ✔ own | ✔ book | – | ✔ queue + assigned | ✔ with settlement (no narrative) | ✔ metadata only |
| claim:review / claim:assign / appeal:decide | – | – | – | ✔ (assigned only) | – | – |
| appeal:file | ✔ | – | – | – | – | – |
| document:upload / document:read | ✔ own | ✔ book | – | ✔ assigned claims | – | – |
| settlement:read / settlement:manage | read own | – | – | – | ✔ | read |
| product:manage / user:manage / audit:read / jobs:manage | – | – | – | – | – | ✔ |

"Admin" deliberately **cannot** decide claims, release payments or read documents (privilege boundary; tested).

## Record-level rules (server-side SQL predicates, `access.ts`)
| Resource | Visible to |
|---|---|
| quote / policy | holder; the customer's agent (`agent_id` or customer's `agent_id`); underwriter & admin (all) |
| claim | claimant; claimant's agent; officer **if assigned** or the claim is in the unassigned/appeal queue; finance if a settlement exists; admin (metadata) |
| document | claimant; claimant's agent; **assigned** officer. Never finance/underwriter/admin |
| settlement | finance, admin; claimant (own) |

Non-visible ⇒ `404`. Missing permission ⇒ `403`.

## Controls checklist
* **Input**: every route has a zod schema (body/query); money = strings with regex; unknown JSON rejected; body limit 3 MB; uploads: type allow-list + magic-byte check + 2 MB cap + sanitized filename + random 192-bit storage key (never exposed, no public URL).
* **Authn**: bcrypt(10); generic login error; 5 failures ⇒ 15-min lock; per-IP rate limit; refresh rotation + reuse detection (revokes all sessions); immediate revocation on logout/deactivation/role change.
* **Secrets**: `.env.example` placeholders only; production refuses default secrets (`config.ts`); gitleaks in CI.
* **Webhooks**: HMAC-SHA256, timestamp tolerance, timing-safe compare, replay de-duplication.
* **Logs**: redact `password|token|secret|authorization|nationalId|dateOfBirth|contentBase64|signature`; errors never contain stack traces (tested).
* **Headers**: `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `Cache-Control: no-store`, CORS allow-list; HSTS at the proxy.
* **Audit**: `audit_logs` and `claim_events` are append-only (DB triggers, tested incl. TRUNCATE). Every approval records actor, role, request id, rule version.
* **Sensitive fields**: national id masked (`***456`) for everyone but the owner; claim narrative/eligibility hidden from finance & admin.
* **Sandbox**: `/sandbox/*` returns 404 unless `SANDBOX_ENABLED=true` (must be false when internet-facing).

## Known gaps (honest)
* Tokens in `sessionStorage` (D-09); no CSP header yet; no MFA; no malware scanner (document "processing" is an integrity re-hash); rate limiter is per-process; no field-level encryption at rest for `national_id` (synthetic IDs only); TLS is terminated at the proxy and was **not** verified on a public host.
