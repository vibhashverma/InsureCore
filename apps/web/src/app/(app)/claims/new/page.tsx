'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Loading, Select, Textarea } from '@/components/ui';
import { api, newKey } from '@/lib/api';
import { money, titleCase, validate } from '@/lib/format';
import { claimSchema } from '@/lib/schemas';
import { useApi } from '@/lib/hooks';

const CAUSES = ['COLLISION', 'THEFT', 'FIRE', 'WATER_DAMAGE', 'BURGLARY', 'TRIP_CANCEL', 'BAGGAGE_LOSS', 'HOSPITALIZATION', 'RACING', 'OTHER'];

function Form() {
  const sp = useSearchParams(); const router = useRouter();
  const policies = useApi<any[]>('/policies?limit=100');
  const [f, setF] = useState({ policyId: sp.get('policy') ?? '', coverageId: '', causeCode: '', lossDate: new Date().toISOString().slice(0, 10), amountClaimed: '', description: '' });
  const detail = useApi<any>(f.policyId ? `/policies/${f.policyId}` : null);
  const [errors, setErrors] = useState<Record<string, string>>({}); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const [key] = useState(newKey); // one key per form instance => double-clicks / retries cannot create two claims
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const v = validate(claimSchema, f); if (!v.ok) { setErrors(v.errors); return; } setErrors({}); setBusy(true);
    try { const r = await api('/claims', { method: 'POST', body: v.value, idempotencyKey: key }); router.push(`/claims/${r.data.id}`); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  if (policies.isLoading) return <Loading />;
  return <form onSubmit={submit} noValidate className="max-w-2xl space-y-4" aria-label="New claim">
    <Card title="What happened?"><div className="grid gap-3 sm:grid-cols-2">
      <Field label="Policy" error={errors.policyId}>{(p) => <Select {...p} value={f.policyId} onChange={(e) => setF({ ...f, policyId: e.target.value, coverageId: '' })}><option value="">Select…</option>
        {policies.data?.data.filter((x: any) => x.effective_status === "active").map((x: any) => <option key={x.id} value={x.id}>{x.number} — {x.product_name}</option>)}</Select>}</Field>
      <Field label="Coverage" error={errors.coverageId}>{(p) => <Select {...p} value={f.coverageId} onChange={set('coverageId')} disabled={!detail.data}><option value="">Select…</option>
        {detail.data?.data.coverages.map((c: any) => <option key={c.coverage_id} value={c.coverage_id}>{c.name} (limit {money(c.limit_amount)})</option>)}</Select>}</Field>
      <Field label="Cause of loss" error={errors.causeCode}>{(p) => <Select {...p} value={f.causeCode} onChange={set('causeCode')}><option value="">Select…</option>{CAUSES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select>}</Field>
      <Field label="Date of loss" error={errors.lossDate}>{(p) => <Input {...p} type="date" max={new Date().toISOString().slice(0, 10)} value={f.lossDate} onChange={set('lossDate')} />}</Field>
      <Field label="Amount claimed" error={errors.amountClaimed}>{(p) => <Input {...p} inputMode="decimal" value={f.amountClaimed} onChange={set('amountClaimed')} />}</Field></div>
      <div className="mt-3"><Field label="Description" error={errors.description}>{(p) => <Textarea {...p} value={f.description} onChange={set('description')} />}</Field></div></Card>
    <p className="text-sm text-slate-600">You will upload supporting evidence on the next page. Do not include real personal data — this is a synthetic demo.</p>
    <ErrorBanner error={err} /><Button type="submit" loading={busy}>Create claim</Button></form>;
}
export default function NewClaim() {
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Submit a claim</h1><Suspense><Form /></Suspense></div>;
}
