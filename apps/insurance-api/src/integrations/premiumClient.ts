import { config } from '../config';
import { AppError } from '../errors';
import { log } from '../logger';

/** HTTP client for the FastAPI premium/eligibility service. Calculations are pure => safe to retry. */
export interface PremiumClient {
  quote(input: unknown, requestId?: string): Promise<any>;
  claimCalc(input: unknown, requestId?: string): Promise<any>;
}

async function post(path: string, body: unknown, requestId?: string, attempts = 3, timeoutMs = 3000) {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(config.premiumUrl + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(requestId ? { 'x-request-id': requestId } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 500) throw new Error(`upstream ${res.status}`);
      const json: any = await res.json().catch(() => ({}));
      if (res.status >= 400) throw new AppError(422, 'PREMIUM_INPUT_REJECTED', 'Premium service rejected the input', json?.detail);
      return json;
    } catch (e) {
      if (e instanceof AppError) throw e;
      lastErr = e;
      log.warn('premium service call failed', { path, attempt: i, err: (e as Error).message, requestId });
      if (i < attempts) await new Promise((r) => setTimeout(r, 100 * 2 ** i));
    }
  }
  throw new AppError(503, 'PREMIUM_UNAVAILABLE', 'Premium service is temporarily unavailable', { cause: (lastErr as Error)?.message });
}

export const httpPremiumClient: PremiumClient = {
  quote: (i, rid) => post('/v1/quote', i, rid),
  claimCalc: (i, rid) => post('/v1/claims/calculate', i, rid),
};
export let premium: PremiumClient = httpPremiumClient;
export function setPremiumClient(c: PremiumClient) { premium = c; }
