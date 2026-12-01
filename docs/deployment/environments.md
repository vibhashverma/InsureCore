# Reproducible configuration across local / staging / production

One code base, one image set; **only environment variables differ** (never committed; `.env.example` lists them all).

| Variable | local | staging | production |
|---|---|---|---|
| `NODE_ENV` | development | staging | production (**rejects default secrets**) |
| `DATABASE_URL` | embedded PG :5439 | staging PG | managed PG, TLS, restricted network |
| `JWT_SECRET` / `WEBHOOK_SECRET` / `INTERNAL_SERVICE_TOKEN` | dev defaults | GitHub *staging* environment secrets | GitHub *production* environment secrets |
| `SANDBOX_ENABLED` | true | true (demo) | **false** |
| `CORS_ORIGIN` | http://localhost:3100 | https://staging.example | https://example |
| `LOG_LEVEL` | info | info | info/warn |
| `STORAGE_DIR` | ./storage | volume | encrypted volume (or S3 adapter) |

Reproduction proof for *local*: `scripts/start-local.ps1` from a clean clone. Staging/production proof requires the pipeline to run (it has not: no GitHub remote).
Promotion path: PR → CI → merge `main` → images tagged `main-<sha>` → **staging** (automatic) → tag `vX.Y.Z` → **production** (manual approval on the `production` environment) → pre-deploy encrypted backup → smoke test.
