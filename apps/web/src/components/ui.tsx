'use client';
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ApiError } from '@/lib/api';
import { titleCase } from '@/lib/format';

export function Button({ variant = 'primary', loading, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean }) {
  const v = { primary: 'bg-brand-600 text-white hover:bg-brand-700', secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white hover:bg-red-700', ghost: 'text-brand-700 hover:bg-brand-50' }[variant];
  return <button {...p} disabled={p.disabled || loading} aria-busy={loading || undefined}
    className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${v} ${className}`}>
    {loading && <Spinner small />}{children}</button>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span role="status" aria-label="Loading" className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${small ? 'h-3.5 w-3.5' : 'h-6 w-6'}`} />;
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-slate-200 bg-white shadow-sm ${className}`}>
    {(title || actions) && <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-800">{title}</h2>{actions}</header>}
    <div className="p-4">{children}</div></section>;
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (p: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId(); const eid = `${id}-e`;
  return <div className="space-y-1">
    <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
    {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? eid : undefined })}
    {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
    {error && <p id={eid} role="alert" className="text-xs font-medium text-red-600">{error}</p>}</div>;
}
const inputCls = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-500 aria-[invalid=true]:border-red-500';
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`${inputCls} ${p.className ?? ''}`} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`${inputCls} ${p.className ?? ''}`} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...p} className={`${inputCls} ${p.className ?? ''}`} />;

const tone = (s: string) => {
  if (/paid|closed|approved|active|issued|accepted|verified|applied|reconciled|processed|sent|eligible$/i.test(s) && !/in_?eligible|not/i.test(s)) return 'bg-emerald-100 text-emerald-800';
  if (/reject|declin|fail|cancel|expired|ineligible|denied/i.test(s)) return 'bg-red-100 text-red-800';
  if (/pending|review|referred|awaiting|incomplete|requested|queued|initiated|submitted|assigned|quoted/i.test(s)) return 'bg-amber-100 text-amber-800';
  return 'bg-slate-100 text-slate-700';
};
export const Badge = ({ value }: { value: string }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone(value)}`}>{titleCase(value)}</span>;

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  return <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
    <p className="font-medium">{e.message || 'Something went wrong'}</p>
    {Array.isArray(e.details) && <ul className="mt-1 list-disc pl-5">{(e.details as any[]).map((d, i) => <li key={i}>{typeof d === 'string' ? d : d.message ? `${d.path ? d.path + ': ' : ''}${d.message}` : JSON.stringify(d)}</li>)}</ul>}
    {e.requestId && <p className="mt-1 text-xs text-red-600">Reference: {e.requestId}</p>}</div>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-md border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{children}</div>;
export const Loading = () => <div className="flex items-center gap-2 p-6 text-sm text-slate-500"><Spinner /> Loading…</div>;

export function Table({ head, children, caption }: { head: string[]; children: ReactNode; caption: string }) {
  return <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><caption className="sr-only">{caption}</caption>
    <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><tr>{head.map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-slate-100">{children}</tbody></table></div>;
}
export const Td = ({ children, className = '' }: { children?: ReactNode; className?: string }) => <td className={`px-3 py-2 align-top ${className}`}>{children}</td>;

export function Pager({ page, onChange }: { page?: { limit: number; offset: number; total: number }; onChange: (offset: number) => void }) {
  if (!page || page.total <= page.limit) return null;
  const last = page.offset + page.limit >= page.total;
  return <nav aria-label="Pagination" className="flex items-center justify-between pt-3 text-sm text-slate-600">
    <span>{page.offset + 1}–{Math.min(page.offset + page.limit, page.total)} of {page.total}</span>
    <span className="flex gap-2"><Button variant="secondary" disabled={page.offset === 0} onClick={() => onChange(Math.max(0, page.offset - page.limit))}>Previous</Button>
      <Button variant="secondary" disabled={last} onClick={() => onChange(page.offset + page.limit)}>Next</Button></span></nav>;
}

export const KV = ({ k, children }: { k: string; children: ReactNode }) => <div><dt className="text-xs uppercase tracking-wide text-slate-500">{k}</dt><dd className="mt-0.5 text-sm text-slate-900">{children}</dd></div>;
export const Stat = ({ label, value }: { label: string; value: ReactNode }) => <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div>;
