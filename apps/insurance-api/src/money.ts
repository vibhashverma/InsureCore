import { z } from 'zod';

/** Money crosses the API as a decimal STRING (never a JS float). Compared as integer cents via BigInt. */
export const moneySchema = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'must be a decimal string with up to 2 decimals');
export const positiveMoney = moneySchema.refine((v) => toCents(v) > 0n, 'must be greater than 0');

export function toCents(v: string): bigint {
  const [i, f = ''] = v.split('.');
  return BigInt(i) * 100n + BigInt((f + '00').slice(0, 2));
}
export function fromCents(c: bigint): string {
  const neg = c < 0n; const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
export const cmp = (a: string, b: string) => { const x = toCents(a), y = toCents(b); return x < y ? -1 : x > y ? 1 : 0; };
