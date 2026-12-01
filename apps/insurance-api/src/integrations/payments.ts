import crypto from 'node:crypto';
import { query } from '../db';
import { config } from '../config';

/** Payment provider adapter. ONLY a SANDBOX implementation exists: no real money moves, no real PSP is called.
 *  Provider ledger lives in `sandbox_payments`. Idempotent by key: same key => same payment (deterministic ref). */
export interface PaymentProvider {
  readonly name: string;
  createPayment(i: { idempotencyKey: string; amount: string }): Promise<{ providerRef: string; status: 'pending' }>;
  getPayment(ref: string): Promise<{ status: 'pending' | 'succeeded' | 'failed'; amount: string } | null>;
  /** Lookup by OUR idempotency key: recovers payments whose creation ack was lost (INC-5). */
  getByIdempotencyKey(key: string): Promise<{ ref: string; status: 'pending' | 'succeeded' | 'failed'; amount: string } | null>;
}

export type SandboxBehavior = 'ok' | 'timeout' | 'decline' | 'error';
export const sandboxControl = { behavior: 'ok' as SandboxBehavior };

export class SandboxPaymentProvider implements PaymentProvider {
  readonly name = 'sandbox-pay';
  async createPayment({ idempotencyKey, amount }: { idempotencyKey: string; amount: string }) {
    if (sandboxControl.behavior === 'timeout') { await new Promise((r) => setTimeout(r, config.providerTimeoutMs + 500)); }
    if (sandboxControl.behavior === 'error') throw new Error('sandbox provider 503');
    if (sandboxControl.behavior === 'decline') throw Object.assign(new Error('card declined (sandbox)'), { declined: true });
    const ref = 'sbx_' + crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 20);
    await query(
      `INSERT INTO sandbox_payments(ref, idempotency_key, amount, status) VALUES ($1,$2,$3,'pending') ON CONFLICT (idempotency_key) DO NOTHING`,
      [ref, idempotencyKey, amount]);
    return { providerRef: ref, status: 'pending' as const };
  }
  async getPayment(ref: string) {
    const { rows } = await query('SELECT status, amount FROM sandbox_payments WHERE ref=$1', [ref]);
    return rows[0] ?? null;
  }
  async getByIdempotencyKey(key: string) {
    const { rows } = await query('SELECT ref, status, amount FROM sandbox_payments WHERE idempotency_key=$1', [key]);
    return rows[0] ?? null;
  }
  async setStatus(ref: string, status: 'succeeded' | 'failed') {
    await query(`UPDATE sandbox_payments SET status=$2 WHERE ref=$1 AND status='pending'`, [ref, status]);
  }
}
export const paymentProvider = new SandboxPaymentProvider();

// ---- webhook signature: header "t=<unix>,v1=<hex hmac-sha256(secret, `${t}.${rawBody}`)>" ----
export function signWebhook(rawBody: string, t = Math.floor(Date.now() / 1000), secret = config.webhookSecret) {
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}
export function verifyWebhook(rawBody: string, header: string | undefined, toleranceSec = 300, secret = config.webhookSecret) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(parts.v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
