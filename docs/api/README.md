# API documentation

* **OpenAPI 3.1** — [`openapi.json`](openapi.json), **generated from the live route registry** (`npm run openapi -w @insurecore/insurance-api`) and served at `GET /api/v1/openapi.json`. A test (`API contract`) fails if any registered route is missing from it.
* **Postman** — [`postman_collection.json`](postman_collection.json) (66 requests, 20 folders) generated from the OpenAPI by `scripts/gen-docs.mjs`; run *Auth → POST /auth/login* first (stores the token), set `{{baseUrl}}`.
* **Swagger UI** — the Python services expose `/docs`. For the Express API, import `openapi.json` into https://editor.swagger.io or Postman (no extra runtime dependency was added).

## Conventions
| Topic | Rule |
|---|---|
| Base path / versioning | `/api/v1` |
| Success | `{ "data": … }`; lists add `"page": { limit, offset, total }` (limit ≤ 100) |
| Errors | `{ "error": { "code", "message", "details?", "requestId" } }` — never stack traces |
| Auth | `Authorization: Bearer <JWT>` (15 min) + `POST /auth/refresh` (rotating) |
| Request id | send `x-request-id` (echoed) or one is generated; appears in logs and error bodies |
| Idempotency | `Idempotency-Key` header — **required** on `POST /settlements/:id/pay`; optional (replay-safe) on claim create/assign/start-review/decision/appeal/close/approve/reconcile |
| Money | decimal **strings** (`"2500.00"`), never numbers |
| Dates | `YYYY-MM-DD`; coverage window `[effective, expiration)` |
| Status codes | 200/201, 202 (async/unknown outcome), 400 validation, 401, 403 (role), 404 (not found **or not yours**), 409 (state/idempotency conflict), 422 (business rule), 423 (locked), 429, 503 (dependency) |

## Key contracts (see OpenAPI for all)
Quotes `POST /quotes`, `POST /quotes/:id/accept|decision|issue` · Policies `GET /policies`, `POST /policies/:id/renew|cancel|endorsements`, `POST /endorsements/:id/decision` · Claims `POST /claims`, `POST /claims/:id/submit|assign|start-review|request-evidence|assessment|decision|appeal|appeal/start-review|appeal/decision|close` · Evidence `POST /documents`, `GET /documents`, `GET /documents/:id/download` · Settlement `GET /settlements`, `POST /settlements/:id/approve|pay|reconcile|sync-provider`.

### Webhook: `POST /api/v1/webhooks/payments` (provider → InsureCore)
```
x-insurecore-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(WEBHOOK_SECRET, "<t>.<raw body>")>
{ "id": "evt_123", "type": "payment.succeeded" | "payment.failed",
  "data": { "provider_ref": "sbx_…", "amount": "2500.00", "idempotency_key": "<optional, ours>" } }
```
* 401 if signature missing/invalid/older than 5 min (replay window); 400 malformed event; 409 `AMOUNT_MISMATCH` (nothing applied; event can be re-sent).
* 200 with `result`: `applied` · `already_applied` · `duplicate_ignored` (same event id) · `unknown_reference` · `ignored_terminal` · `anomaly_success_after_failure` (audited, needs manual review).
* Safe to retry: processing is idempotent by event id **and** by attempt state.

### Sandbox-only (disabled when `SANDBOX_ENABLED=false`)
`POST /sandbox/payments/:ref/deliver {outcome, duplicate}` signs and delivers the webhook itself; `POST /sandbox/behavior {behavior: ok|timeout|decline|error}` injects provider failures.
