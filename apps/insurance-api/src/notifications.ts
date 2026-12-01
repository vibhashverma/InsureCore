import type { Db } from './db';
import { query } from './db';
import { enqueue } from './jobs';

/** Writes the notification row and a delivery job in the caller's transaction (outbox). Delivery = SANDBOX email/SMS adapter. */
export async function notify(db: Db, userId: string | null, subject: string, body: string, channels: ('email' | 'sms' | 'inapp')[] = ['inapp', 'email']) {
  if (!userId) return;
  for (const ch of channels) {
    const { rows } = await db.query(`INSERT INTO notifications(user_id, channel, subject, body, status) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [userId, ch, subject, body, ch === 'inapp' ? 'sent' : 'queued']);
    if (ch !== 'inapp') await enqueue(db, 'deliver_notification', { id: rows[0].id }, `notif-${rows[0].id}`);
  }
}

export const sandboxMessaging = {
  failNext: 0, // test hook: number of upcoming sends to fail
  async send(channel: string, notificationId: number) {
    if (this.failNext > 0) { this.failNext--; throw new Error('sandbox messaging provider unavailable'); }
    await query(`UPDATE notifications SET status='sent' WHERE id=$1 AND status<>'sent'`, [notificationId]); // idempotent
  },
};
