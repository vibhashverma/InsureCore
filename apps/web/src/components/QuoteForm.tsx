'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { dateStr, money, moneyStr, validate } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, ErrorBanner, Field, Input, Loading, Select } from './ui';

const REGIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST', 'COASTAL'];
export const quoteFormSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the applicant\'s full name'),
  dateOfBirth: dateStr,
  region: z.string().min(2, 'Choose a region'),
  priorClaims: z.coerce.number().int('Whole number').min(0, 'Cannot be negative').max(50),
  termStart: dateStr,
});

interface Cov { id: string; code: string; name: string; description: string; min_limit: string; max_limit: string; default_deductible: string; mandatory: boolean; rate: string }
interface Product { id: string; code: string; name: string; coverages: Cov[]; requires_underwriting: boolean; min_age: number; max_age: number }

export function QuoteForm({ mode, productId }: { mode: 'preview' | 'create'; productId?: string }) {
  const { me } = useAuth(); const router = useRouter();
  const products = useApi<Product[]>('/products');
  const customers = useApi<any[]>(mode === 'create' && me?.role === 'agent' ? '/customers?limit=100' : null);
  const [pid, setPid] = useState(productId ?? '');
  const product = useMemo(() => products.data?.data.find((p) => p.id === pid), [products.data, pid]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ fullName: me?.fullName ?? '', dateOfBirth: '', region: 'NORTH', priorClaims: '0', termStart: today, customerId: '', elevated: false });
  const [sel, setSel] = useState<Record<string, { on: boolean; limit: string; deductible: string }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [result, setResult] = useState<any>(null);

  useEffect(() => {
    if (!product) return;
    setSel(Object.fromEntries(product.coverages.map((c) => [c.id, { on: c.mandatory, limit: c.min_limit, deductible: c.default_deductible }])));
    setResult(null);
  }, [product]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setResult(null);
    if (!product) { setErrors({ product: 'Choose a product' }); return; }
    const v = validate(quoteFormSchema, f);
    const errs: Record<string, string> = v.ok ? {} : { ...v.errors };
    const selections = product.coverages.filter((c) => sel[c.id]?.on).map((c) => ({ coverageId: c.id, limit: sel[c.id].limit, deductible: sel[c.id].deductible }));
    if (!selections.length) errs.coverages = 'Select at least one coverage';
    product.coverages.forEach((c) => {
      const s = sel[c.id]; if (!s?.on) return;
      if (!moneyStr.safeParse(s.limit).success) errs[`limit.${c.id}`] = 'Enter an amount like 20000.00';
      else if (Number(s.limit) < Number(c.min_limit) || Number(s.limit) > Number(c.max_limit)) errs[`limit.${c.id}`] = `Between ${money(c.min_limit)} and ${money(c.max_limit)}`;
      if (!moneyStr.safeParse(s.deductible).success) errs[`ded.${c.id}`] = 'Enter an amount like 500.00';
      else if (Number(s.deductible) >= Number(s.limit)) errs[`ded.${c.id}`] = 'Must be below the limit';
    });
    if (mode === 'create' && me?.role === 'agent' && !f.customerId) errs.customerId = 'Choose a customer';
    setErrors(errs);
    if (Object.keys(errs).length || !v.ok) return;
    const end = new Date(new Date(f.termStart).getTime() + 365 * 86400000).toISOString().slice(0, 10);
    const body: any = { productId: product.id, termStart: v.value.termStart, termEnd: end, selections,
      applicant: { fullName: v.value.fullName, dateOfBirth: v.value.dateOfBirth, region: v.value.region, priorClaims: v.value.priorClaims, ...(f.elevated ? { riskClass: 'elevated' } : {}) } };
    if (me?.role === 'agent' && f.customerId) body.customerId = f.customerId;
    setBusy(true);
    try {
      if (mode === 'preview') setResult((await api('/public/quote-preview', { method: 'POST', body, auth: false })).data);
      else { const r = await api('/quotes', { method: 'POST', body }); router.push(`/quotes/${r.data.id}`); }
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };

  if (products.isLoading) return <Loading />;
  if (products.error) return <ErrorBanner error={products.error} />;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  return <form onSubmit={submit} noValidate className="space-y-4" aria-label="Quote request">
    <Card title="1. Product">
      <Field label="Insurance product" error={errors.product}>{(p) => <Select {...p} value={pid} onChange={(e) => setPid(e.target.value)}>
        <option value="">Select a product…</option>{products.data?.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
      {product?.requires_underwriting && <p className="mt-2 text-sm text-amber-700">This product is always reviewed by an underwriter before it can be accepted.</p>}
    </Card>
    {product && <>
      <Card title="2. Applicant & eligibility questionnaire">
        <div className="grid gap-3 sm:grid-cols-2">
          {mode === 'create' && me?.role === 'agent' && <Field label="Customer" error={errors.customerId}>{(p) => <Select {...p} value={f.customerId} onChange={set('customerId')}><option value="">Select customer…</option>
            {customers.data?.data.map((c: any) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</Select>}</Field>}
          <Field label="Full name" error={errors.fullName}>{(p) => <Input {...p} value={f.fullName} onChange={set('fullName')} autoComplete="name" />}</Field>
          <Field label="Date of birth" error={errors.dateOfBirth} hint={`Eligible ages for this product: ${product.min_age}–${product.max_age}`}>{(p) => <Input {...p} type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} />}</Field>
          <Field label="Region" error={errors.region}>{(p) => <Select {...p} value={f.region} onChange={set('region')}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</Select>}</Field>
          <Field label="Claims in the last 5 years" error={errors.priorClaims}>{(p) => <Input {...p} inputMode="numeric" value={f.priorClaims} onChange={set('priorClaims')} />}</Field>
          <Field label="Cover starts on" error={errors.termStart} hint="Policies run for 12 months">{(p) => <Input {...p} type="date" min={today} value={f.termStart} onChange={set('termStart')} />}</Field>
          {mode === 'create' && me?.role === 'agent' && <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={f.elevated} onChange={(e) => setF({ ...f, elevated: e.target.checked })} /> Elevated risk (refer to underwriter)</label>}
        </div>
      </Card>
      <Card title="3. Coverage">
        {errors.coverages && <p role="alert" className="mb-2 text-sm font-medium text-red-600">{errors.coverages}</p>}
        <div className="space-y-4">{product.coverages.map((c) => { const s = sel[c.id]; if (!s) return null; return <fieldset key={c.id} className="rounded-md border border-slate-200 p-3">
          <legend className="px-1 text-sm font-semibold"><label className="flex items-center gap-2"><input type="checkbox" checked={s.on} disabled={c.mandatory} onChange={(e) => setSel({ ...sel, [c.id]: { ...s, on: e.target.checked } })} />{c.name}{c.mandatory && <Badge value="required" />}</label></legend>
          <p className="mb-2 text-xs text-slate-500">{c.description}</p>
          {s.on && <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Limit (${money(c.min_limit)} – ${money(c.max_limit)})`} error={errors[`limit.${c.id}`]}>{(p) => <Input {...p} inputMode="decimal" value={s.limit} onChange={(e) => setSel({ ...sel, [c.id]: { ...s, limit: e.target.value } })} />}</Field>
            <Field label="Deductible" error={errors[`ded.${c.id}`]}>{(p) => <Input {...p} inputMode="decimal" value={s.deductible} onChange={(e) => setSel({ ...sel, [c.id]: { ...s, deductible: e.target.value } })} />}</Field></div>}
        </fieldset>; })}</div>
      </Card>
      <ErrorBanner error={err} />
      <Button type="submit" loading={busy}>{mode === 'preview' ? 'Calculate estimate' : 'Create quote'}</Button>
    </>}
    {result && <Card title="Your estimate"><div aria-live="polite" className="space-y-2">
      <p>Eligibility: <Badge value={result.eligibility.status} /> {result.eligibility.reasons?.map((r: string) => <span key={r} className="ml-2 text-xs text-slate-600">{r}</span>)}</p>
      {result.premium ? <><p className="text-3xl font-semibold">{money(result.premium.premium)} <span className="text-sm font-normal text-slate-500">for the 12-month term</span></p>
        <ul className="text-sm text-slate-600">{result.premium.coverage_lines.map((l: any) => <li key={l.code}>{l.code}: {money(l.net)} (limit {money(l.limit)}, deductible {money(l.deductible)})</li>)}</ul>
        <p className="text-xs text-slate-500">Rating rules version {result.ruleVersion}. {result.disclaimer}</p></> : <p className="text-sm text-red-700">We cannot offer this cover for the details provided.</p>}
      <p className="text-sm">To save this as a quote and apply, <a className="font-medium text-brand-700 underline" href="/login">sign in</a>.</p></div></Card>}
  </form>;
}
