import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config';
import { log } from './logger';

// pg returns NUMERIC/DATE as strings by default (exact decimals preserved). DATE kept as 'YYYY-MM-DD' strings
// to avoid timezone shifts. See DECISIONS.md D-03.
import pg from 'pg';
pg.types.setTypeParser(1082, (v: string) => v);

// INC-6: business date = UTC date. Every session runs in UTC so current_date/now()::date agree with the browser and the Python service.
export const pool = new Pool({ connectionString: config.databaseUrl, max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, options: '-c timezone=UTC' });
pool.on('error', (e) => log.error('pg pool error', { err: e.message }));

export type Db = Pick<PoolClient, 'query'>;

export async function query<T extends QueryResultRow = any>(sql: string, params: unknown[] = []) {
  return pool.query<T>(sql, params);
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected
/** Run fn in a transaction (READ COMMITTED + explicit row locks). Retries on deadlock/serialization failure. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e: any) {
      await c.query('ROLLBACK').catch(() => {});
      if (RETRYABLE.has(e?.code) && i < attempts) continue;
      throw e;
    } finally {
      c.release();
    }
  }
}

export function migrationsDir() {
  return path.resolve(process.cwd(), process.env.MIGRATIONS_DIR ?? '../../database/migrations');
}

/** Forward-only, checksummed migrations. Each file runs in its own transaction. */
export async function migrate(dir = migrationsDir()) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const f of files) {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    const { rows } = await pool.query('SELECT checksum FROM schema_migrations WHERE name=$1', [f]);
    if (rows[0]) {
      if (rows[0].checksum !== checksum) throw new Error(`Migration ${f} was modified after being applied`);
      continue;
    }
    await tx(async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations(name, checksum) VALUES ($1,$2)', [f, checksum]);
    });
    applied.push(f);
  }
  return applied;
}
