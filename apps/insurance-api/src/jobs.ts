import type { Db } from './db';
import { query, tx } from './db';
import { log } from './logger';

/** Postgres-backed job queue (FOR UPDATE SKIP LOCKED). Enqueue inside the business transaction = transactional outbox.
 *  Handlers MUST be idempotent: jobs are at-least-once. */
export async function enqueue(db: Db | null, type: string, payload: Record<string, unknown>, dedupeKey?: string, delaySec = 0) {
  const sql = `INSERT INTO jobs(type, payload, dedupe_key, run_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4)) ON CONFLICT (dedupe_key) DO NOTHING`;
  const p = [type, JSON.stringify(payload), dedupeKey ?? null, delaySec];
  if (db) await db.query(sql, p); else await query(sql, p);
}

export type JobHandler = (payload: any, job: { id: number; attempts: number }) => Promise<void>;

export async function recoverStale(minutes = 5) {
  const r = await query(`UPDATE jobs SET status='queued', updated_at=now() WHERE status='running' AND updated_at < now() - make_interval(mins => $1)`, [minutes]);
  return r.rowCount ?? 0;
}

/** Process at most one job. Returns false when the queue is empty. */
export async function runOne(handlers: Record<string, JobHandler>): Promise<boolean> {
  const job = await tx(async (c) => {
    const { rows } = await c.query(
      `SELECT * FROM jobs WHERE status='queued' AND run_at <= now() ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (!rows[0]) return null;
    await c.query(`UPDATE jobs SET status='running', attempts=attempts+1, updated_at=now() WHERE id=$1`, [rows[0].id]);
    return { ...rows[0], attempts: rows[0].attempts + 1 };
  });
  if (!job) return false;
  try {
    const h = handlers[job.type];
    if (!h) throw new Error(`no handler for ${job.type}`);
    await h(job.payload, { id: job.id, attempts: job.attempts });
    await query(`UPDATE jobs SET status='done', last_error=NULL, updated_at=now() WHERE id=$1`, [job.id]);
  } catch (e: any) {
    const dead = job.attempts >= job.max_attempts;
    log.warn('job failed', { jobId: job.id, type: job.type, attempts: job.attempts, dead, err: e.message });
    await query(
      `UPDATE jobs SET status=$2, last_error=$3, run_at = now() + make_interval(secs => $4), updated_at=now() WHERE id=$1`,
      [job.id, dead ? 'failed' : 'queued', String(e.message).slice(0, 500), Math.min(300, 2 ** job.attempts)]);
  }
  return true;
}

export async function drain(handlers: Record<string, JobHandler>, max = 200) {
  let n = 0;
  while (n < max && (await runOne(handlers))) n++;
  return n;
}

export async function requeueFailed(id?: number) {
  const r = await query(`UPDATE jobs SET status='queued', attempts=0, run_at=now(), updated_at=now() WHERE status='failed' AND ($1::bigint IS NULL OR id=$1)`, [id ?? null]);
  return r.rowCount ?? 0;
}
