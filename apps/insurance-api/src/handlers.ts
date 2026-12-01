import crypto from 'node:crypto';
import { query } from './db';
import { storage } from './integrations/storage';
import type { JobHandler } from './jobs';
import { sandboxMessaging } from './notifications';
import { log } from './logger';

/** Background job handlers. All idempotent (jobs are at-least-once). */
export const handlers: Record<string, JobHandler> = {
  // Document post-processing: re-verify stored bytes against recorded hash (stand-in for malware scan / OCR). SANDBOX/mock.
  async process_document({ documentId }) {
    const d = (await query('SELECT * FROM documents WHERE id=$1', [documentId])).rows[0];
    if (!d || d.status !== 'uploaded') return;
    const data = await storage.get(d.storage_key);
    const ok = crypto.createHash('sha256').update(data).digest('hex') === d.sha256;
    await query('UPDATE documents SET status=$2 WHERE id=$1', [d.id, ok ? 'processed' : 'rejected']);
    if (!ok) log.error('document integrity failure', { documentId });
  },
  async deliver_notification({ id }) {
    await sandboxMessaging.send('email', id);
  },
  async expire_policies() {
    const r = await query(`UPDATE policies SET status='expired' WHERE status='active' AND expiration_date <= current_date RETURNING id`);
    for (const row of r.rows) await query(`INSERT INTO policy_status_history(policy_id, from_status, to_status, reason) VALUES ($1,'active','expired','term ended')`, [row.id]);
  },
  async expire_quotes() {
    const r = await query(`UPDATE quotes SET status='expired' WHERE status IN ('quoted','approved','referred') AND expires_at < now() RETURNING id`);
    for (const row of r.rows) await query(`INSERT INTO quote_status_history(quote_id, to_status, reason) VALUES ($1,'expired','quote validity ended')`, [row.id]);
  },
  // Safety net for lost webhooks: find attempts stuck >5 min and report; recovery is the explicit /sync-provider endpoint.
  async reconcile_payments() {
    const { rows } = await query(`SELECT id, settlement_id FROM payment_attempts WHERE status IN ('initiated','pending') AND updated_at < now() - interval '5 minutes'`);
    for (const r of rows) log.warn('stale payment attempt needs sync', { attemptId: r.id, settlementId: r.settlement_id });
  },
};

export const SCHEDULED = ['expire_policies', 'expire_quotes', 'reconcile_payments'];
