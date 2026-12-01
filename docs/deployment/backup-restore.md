# Backup & restore

## What exists and was run
`scripts/backup-restore.mjs` — **logical, encrypted** backup/restore with a self-checking drill:
`node scripts/backup-restore.mjs drill` (real output: `evidence/assessment-14-deployment/backup-restore-drill.txt`).

| Property | Implementation |
|---|---|
| Consistency | one `REPEATABLE READ READ ONLY` snapshot across all tables |
| Encryption | AES-256-GCM, 32-byte key from `BACKUP_KEY` (secret manager in real life), gzip before encrypt; file header `ICBK1` |
| Integrity | GCM auth tag — a tampered file is rejected **before** any restore (drill proves it) |
| Restore | into an EMPTY database (refuses otherwise) → migrations → bulk load with triggers deferred → sequences reset |
| Verification | per-table row counts, no duplicate settlements, every paid settlement has a successful attempt, every claim has a timeline, audit table still immutable |
| Measured | 32 tables / ~400 rows / ≈5 s end-to-end on a laptop (RTO for *this* data volume only) |

## Production procedure (recommended)
1. Nightly: `pg_dump -Fc` (matching server version) → encrypt (age/KMS) → copy off-host; keep 7 daily / 4 weekly / 12 monthly.
2. Pre-release: the release workflow takes an encrypted backup before deploying a tag.
3. **Restore drill monthly** into a scratch DB; run the verify queries; record RTO/RPO.
4. Document store (`documents` volume) is backed up with the same cadence; the DB holds hashes, so integrity can be proven after restore.
5. Point-in-time recovery needs WAL archiving (not configured here).

## Not done
Off-host copy, WAL/PITR, automated schedule, and a restore of **file** storage were not exercised. The drill ran locally against synthetic data, not a deployed environment.
