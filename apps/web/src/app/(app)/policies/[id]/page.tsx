'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ErrorBanner, Field, Input, KV, Loading, Select, Table, Td } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, dateTime, money, moneyStr, titleCase, validate } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { z } from 'zod';

const endorseSchema = z.object({ coverageId: z.string().uuid('Choose a coverage'), newLimit: moneyStr, effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD') });

export default function PolicyDetail() {
  const { id } = useParams<{ id: string }>(); const { me } = useAuth();
  const { data, isLoading, error } = useApi<any>(`/policies/${id}`);
  const renew = useAction(`/policies/${id}/renew`); const cancel = useAction<{ reason: string }>(`/policies/${id}/cancel`);
  const endorse = useAction<any>(`/policies/${id}/endorsements`);
  const [reason, setReason] = useState(''); const [showCancel, setShowCancel] = useState(false);
  const [e, setE] = useState({ coverageId: '', newLimit: '', effectiveDate: new Date().toISOString().slice(0, 10) }); const [eErr, setEErr] = useState<Record<string, string>>({});
  if (isLoading) return <Loading />; if (error) return <ErrorBanner error={error} />;
  const p = data!.data; const mgr = ['policyholder', 'agent'].includes(me?.role ?? ''); const active = p.effective_status === 'active';
  const sendEndorse = (ev: React.FormEvent) => { ev.preventDefault(); const v = validate(endorseSchema, e); if (!v.ok) { setEErr(v.errors); return; } setEErr({});
    endorse.mutate({ type: 'limit_change', effectiveDate: v.value.effectiveDate, change: { coverageId: v.value.coverageId, newLimit: v.value.newLimit } }); };
  return <div className="space-y-4">
    <h1 className="flex items-center gap-2 text-2xl font-semibold">Policy {p.number} <Badge value={p.effective_status} /></h1>
    <Card title="Overview"><dl className="grid gap-4 sm:grid-cols-4"><KV k="Product">{p.product.name}</KV><KV k="Coverage period">{dateOnly(p.effective_date)} → {dateOnly(p.expiration_date)} <span className="text-xs text-slate-500">(ends at start of expiry day)</span></KV><KV k="Premium">{money(p.premium)}</KV><KV k="Rating rules">v{p.rule_version} <span className="text-xs text-slate-500">(fixed for this policy)</span></KV></dl></Card>
    <Card title="Coverage & deductibles"><Table caption="Coverage" head={['Coverage', 'Limit', 'Deductible']}>{p.coverages.map((c: any) => <tr key={c.coverage_id}><Td>{c.name}</Td><Td>{money(c.limit_amount)}</Td><Td>{money(c.deductible)}</Td></tr>)}</Table></Card>
    <Card title="Insured parties"><ul className="text-sm">{p.insuredParties.map((i: any) => <li key={i.id}>{i.full_name} · {titleCase(i.relationship)} · born {dateOnly(i.date_of_birth)} · ID {i.national_id ?? '—'}</li>)}</ul></Card>
    <ErrorBanner error={renew.error ?? cancel.error ?? endorse.error} />
    {mgr && active && <div className="flex flex-wrap gap-2">
      <Link href={`/claims/new?policy=${p.id}`}><Button>File a claim</Button></Link>
      <Button variant="secondary" loading={renew.isPending} onClick={() => renew.mutate(undefined as never)}>Renew</Button>
      <Button variant="danger" onClick={() => setShowCancel(!showCancel)}>Cancel policy</Button></div>}
    {renew.data && <p role="status" className="text-sm text-emerald-700">Renewed as a new policy — see your policy list.</p>}
    {showCancel && <Card title="Cancel policy"><Field label="Reason">{(x) => <Input {...x} value={reason} onChange={(ev) => setReason(ev.target.value)} />}</Field>
      <Button className="mt-3" variant="danger" loading={cancel.isPending} disabled={reason.trim().length < 3} onClick={() => cancel.mutate({ reason })}>Confirm cancellation</Button></Card>}
    {mgr && active && <Card title="Request a coverage limit change"><form onSubmit={sendEndorse} noValidate className="grid gap-3 sm:grid-cols-4" aria-label="Endorsement request">
      <Field label="Coverage" error={eErr.coverageId}>{(x) => <Select {...x} value={e.coverageId} onChange={(ev) => setE({ ...e, coverageId: ev.target.value })}><option value="">Select…</option>{p.coverages.map((c: any) => <option key={c.coverage_id} value={c.coverage_id}>{c.name}</option>)}</Select>}</Field>
      <Field label="New limit" error={eErr.newLimit}>{(x) => <Input {...x} inputMode="decimal" value={e.newLimit} onChange={(ev) => setE({ ...e, newLimit: ev.target.value })} />}</Field>
      <Field label="Effective date" error={eErr.effectiveDate}>{(x) => <Input {...x} type="date" value={e.effectiveDate} onChange={(ev) => setE({ ...e, effectiveDate: ev.target.value })} />}</Field>
      <div className="flex items-end"><Button type="submit" loading={endorse.isPending}>Request change</Button></div></form>
      {endorse.data && <p role="status" className="mt-2 text-sm text-emerald-700">Request submitted. Premium change: {money(endorse.data.data.premium_delta)} (awaiting underwriter approval).</p>}</Card>}
    <Card title="Endorsements">{p.endorsements.length === 0 ? <p className="text-sm text-slate-500">None.</p> : <Table caption="Endorsements" head={['Type', 'Premium change', 'Effective', 'Status']}>{p.endorsements.map((x: any) => <tr key={x.id}><Td>{titleCase(x.type)}</Td><Td>{money(x.premium_delta)}</Td><Td>{dateOnly(x.effective_date)}</Td><Td><Badge value={x.status} /></Td></tr>)}</Table>}</Card>
    <Card title="History"><ol className="space-y-1 text-sm">{p.history.map((h: any, i: number) => <li key={i}><Badge value={h.to_status} /> <span className="text-slate-500">{dateTime(h.at)} {h.reason ?? ''}</span></li>)}</ol></Card>
  </div>;
}
