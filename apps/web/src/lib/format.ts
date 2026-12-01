import { z } from 'zod';

export const money = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === '') return '—';
  const [i, f = '00'] = String(v).split('.');
  return `$${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(f + '00').slice(0, 2)}`;
};
export const dateOnly = (v?: string | null) => (v ? v.slice(0, 10) : '—');
export const dateTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '—');
export const titleCase = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** Schema-based form validation: returns {values} or {errors}. Server still re-validates everything. */
export function validate<T extends z.ZodType>(schema: T, input: unknown): { ok: true; value: z.infer<T> } | { ok: false; errors: Record<string, string> } {
  const r = schema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const errors: Record<string, string> = {};
  for (const i of r.error.issues) errors[i.path.join('.') || '_'] ??= i.message;
  return { ok: false, errors };
}

export const moneyStr = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount like 1500.00');
export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
