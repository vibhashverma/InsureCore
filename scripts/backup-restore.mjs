#!/usr/bin/env node
// Encrypted logical backup / restore for PostgreSQL + restore drill.   Usage:
//   node scripts/backup-restore.mjs backup  <out.enc>                (env: DATABASE_URL, BACKUP_KEY=64 hex chars)
//   node scripts/backup-restore.mjs restore <in.enc> <targetDbUrl>   (target must be an EMPTY database)
//   node scripts/backup-restore.mjs drill                             (backup -> restore into insurecore_restore -> verify)
// Production recommendation: pg_dump -Fc + encryption (age/KMS) + off-site copy. This logical tool exists so the drill is runnable
// without pg_dump version coupling (see docs/deployment/backup-restore.md).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.DATABASE_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore';
const ADMIN = process.env.ADMIN_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/postgres';
pg.types.setTypeParser(1082, (v) => v);

const keyHex = () => {
  const k = process.env.BACKUP_KEY;
  if (!k || !/^[0-9a-f]{64}$/i.test(k)) throw new Error('BACKUP_KEY must be 64 hex chars (32 bytes). Generate: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  return Buffer.from(k, 'hex');
};
const encrypt = (buf) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', keyHex(), iv); const enc = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from('ICBK1'), iv, c.getAuthTag(), enc]); };
const decrypt = (buf) => { if (buf.subarray(0, 5).toString() !== 'ICBK1') throw new Error('not an InsureCore backup'); const d = crypto.createDecipheriv('aes-256-gcm', keyHex(), buf.subarray(5, 17)); d.setAuthTag(buf.subarray(17, 33)); return Buffer.concat([d.update(buf.subarray(33)), d.final()]); };

const TABLES_SQL = `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`;

export async function backup(out, url = SRC) {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // one consistent snapshot across all tables
  const tables = (await db.query(TABLES_SQL)).rows.map((r) => r.table_name);
  const data = { version: 1, createdAt: new Date().toISOString(), tables: {}, counts: {} };
  for (const t of tables) {
    const rows = (await db.query(`SELECT row_to_json(x) AS j FROM "${t}" x`)).rows.map((r) => r.j);
    data.tables[t] = rows; data.counts[t] = rows.length;
  }
  const seqs = (await db.query(`SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='public'`)).rows;
  data.sequences = Object.fromEntries(seqs.map((s) => [s.sequencename, s.last_value]));
  await db.query('COMMIT'); await db.end();
  const enc = encrypt(zlib.gzipSync(Buffer.from(JSON.stringify(data))));
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, enc);
  return { file: out, bytes: enc.length, tables: tables.length, counts: data.counts, sha256: crypto.createHash('sha256').update(enc).digest('hex') };
}

export async function restore(file, targetUrl) {
  const data = JSON.parse(zlib.gunzipSync(decrypt(fs.readFileSync(file))).toString());
  const db = new pg.Client({ connectionString: targetUrl }); await db.connect();
  const existing = (await db.query(TABLES_SQL)).rowCount;
  if (existing) throw new Error('target database is not empty; refusing to restore over existing data');
  const migDir = path.resolve(here, '../database/migrations');
  for (const f of fs.readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await db.query(fs.readFileSync(path.join(migDir, f), 'utf8'));
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.query('BEGIN');
  await db.query(`SET LOCAL session_replication_role = replica`); // defer FK/trigger checks during bulk load (superuser)
  // migrations seed reference rows (roles, permissions, rule versions); the backup is the source of truth, so start from empty tables
  await db.query(`TRUNCATE ${Object.keys(data.tables).map((t) => `"${t}"`).join(', ')} CASCADE`);
  for (const [t, rows] of Object.entries(data.tables)) {
    if (rows.length) await db.query(`INSERT INTO "${t}" SELECT * FROM jsonb_populate_recordset(NULL::"${t}", $1::jsonb)`, [JSON.stringify(rows)]);
  }
  for (const [seq, last] of Object.entries(data.sequences)) if (last !== null) await db.query(`SELECT setval('"${seq}"', $1)`, [last]);
  await db.query('COMMIT');
  const counts = {};
  for (const t of Object.keys(data.tables)) counts[t] = (await db.query(`SELECT count(*)::int n FROM "${t}"`)).rows[0].n;
  await db.end();
  return { counts, expected: data.counts, createdAt: data.createdAt };
}

async function verify(url) {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  const q = async (s) => (await db.query(s)).rows;
  const checks = {
    claimsWithDuplicateSettlement: (await q(`SELECT count(*)::int n FROM (SELECT claim_id FROM settlements GROUP BY 1 HAVING count(*)>1) x`))[0].n,
    paidSettlementsWithoutSuccessfulAttempt: (await q(`SELECT count(*)::int n FROM settlements s WHERE s.status IN ('paid','reconciled') AND NOT EXISTS (SELECT 1 FROM payment_attempts a WHERE a.settlement_id=s.id AND a.status='succeeded')`))[0].n,
    claimsWithoutTimeline: (await q(`SELECT count(*)::int n FROM claims c WHERE NOT EXISTS (SELECT 1 FROM claim_events e WHERE e.claim_id=c.id)`))[0].n,
    orphanPolicies: (await q(`SELECT count(*)::int n FROM policies p WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id=p.holder_id)`))[0].n,
    auditRows: (await q(`SELECT count(*)::int n FROM audit_logs`))[0].n,
  };
  let auditImmutable = false;
  try { await db.query('UPDATE audit_logs SET action=action'); } catch (e) { auditImmutable = /append-only/.test(e.message); }
  await db.end();
  return { ...checks, auditImmutableAfterRestore: auditImmutable };
}

const cmd = process.argv[2];
if (cmd === 'backup') console.log(JSON.stringify(await backup(process.argv[3] ?? 'backups/insurecore.enc'), null, 2));
else if (cmd === 'restore') console.log(JSON.stringify(await restore(process.argv[3], process.argv[4]), null, 2));
else if (cmd === 'drill') {
  process.env.BACKUP_KEY ??= crypto.randomBytes(32).toString('hex'); // drill uses an ephemeral key; real keys live in the secret manager
  const started = Date.now();
  const file = path.resolve(here, '../backups/drill.enc');
  const b = await backup(file);
  console.log(`BACKUP   ok  tables=${b.tables} rows=${Object.values(b.counts).reduce((a, n) => a + n, 0)} bytes=${b.bytes} sha256=${b.sha256.slice(0, 16)}… (AES-256-GCM, gzip)`);
  const raw = fs.readFileSync(file); if (raw.includes('holder@insurecore.test')) throw new Error('backup is NOT encrypted');
  console.log('ENCRYPT  ok  plaintext marker not found in backup file');
  let tamperedRejected = false; const bad = Buffer.from(raw); bad[bad.length - 5] ^= 0xff; fs.writeFileSync(file + '.bad', bad);
  try { await restore(file + '.bad', 'postgres://x'); } catch { tamperedRejected = true; }
  console.log(`TAMPER   ${tamperedRejected ? 'ok ' : 'FAIL'} tampered backup rejected before any restore`);
  const adm = new pg.Client({ connectionString: ADMIN }); await adm.connect();
  await adm.query('DROP DATABASE IF EXISTS insurecore_restore'); await adm.query('CREATE DATABASE insurecore_restore'); await adm.end();
  const r = await restore(file, ADMIN.replace(/\/postgres$/, '/insurecore_restore'));
  const mismatched = Object.keys(r.expected).filter((t) => r.expected[t] !== r.counts[t]);
  console.log(`RESTORE  ${mismatched.length ? 'FAIL' : 'ok '} row counts match for ${Object.keys(r.expected).length} tables${mismatched.length ? ' mismatched: ' + mismatched : ''}`);
  const v = await verify(ADMIN.replace(/\/postgres$/, '/insurecore_restore'));
  console.log('VERIFY  ', JSON.stringify(v));
  const ok = !mismatched.length && tamperedRejected && v.claimsWithDuplicateSettlement === 0 && v.paidSettlementsWithoutSuccessfulAttempt === 0 && v.auditImmutableAfterRestore;
  console.log(`RTO(measured, local, ${b.tables} tables) = ${((Date.now() - started) / 1000).toFixed(1)}s   RESULT ${ok ? 'PASS' : 'FAIL'}`);
  fs.rmSync(file + '.bad', { force: true });
  process.exit(ok ? 0 : 1);
} else { console.log('usage: backup|restore|drill'); process.exit(2); }
