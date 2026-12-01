'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ErrorBanner, Field, KV, Loading, Table, Td, Textarea } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, dateTime, money, titleCase } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

export default function QuoteDetail() {
  const { id } = useParams<{ id: string }>(); const { me } = useAuth(); const router = useRouter();
  const { data, isLoading, error } = useApi<any>(`/quotes/${id}`);
  const accept = useAction(`/quotes/${id}/accept`, { idempotent: true });
  const issue = useAction<void, any>(`/quotes/${id}/issue`);
  const decide = useAction<{ decision: string; reason: string }>(`/quotes/${id}/decision`);
  const [reason, setReason] = useState(''); const [rErr, setRErr] = useState('');
  if (isLoading) return <Loading />; if (error) return <ErrorBanner error={error} />;
  const q = data!.data; const canTransact = ['policyholder', 'agent'].includes(me?.role ?? '');
  const act = (decision: 'approve' | 'decline') => { if (reason.trim().length < 5) { setRErr('Give a reason of at least 5 characters (it is recorded in the audit trail).'); return; } setRErr(''); decide.mutate({ decision, reason }); };
  return <div className="space-y-4">
    <h1 className="flex items-center gap-2 text-2xl font-semibold">Quote {q.number} <Badge value={q.effective_status} /></h1>
    <Card title="Summary"><dl className="grid gap-4 sm:grid-cols-4"><KV k="Premium">{money(q.premium)}</KV><KV k="Term">{dateOnly(q.term_start)} → {dateOnly(q.term_end)}</KV><KV k="Rule version">{q.rule_version}</KV><KV k="Valid until">{dateTime(q.expires_at)}</KV>
      <KV k="Applicant">{q.applicant.fullName}</KV><KV k="Region">{q.applicant.region}</KV><KV k="Eligibility"><Badge value={q.eligibility.status} /></KV><KV k="Prior claims">{q.applicant.priorClaims}</KV></dl>
      {q.eligibility.reasons?.length > 0 && <p className="mt-3 text-sm text-amber-800">Referral reasons: {q.eligibility.reasons.map(titleCase).join(', ')}</p>}</Card>
    <Card title="Premium breakdown"><Table caption="Premium breakdown" head={['Coverage', 'Limit', 'Deductible', 'Gross', 'Deductible discount', 'Net']}>
      {q.breakdown.coverage_lines.map((l: any) => <tr key={l.code}><Td>{l.code}</Td><Td>{money(l.limit)}</Td><Td>{money(l.deductible)}</Td><Td>{money(l.gross)}</Td><Td>−{money(l.deductible_discount)}</Td><Td>{money(l.net)}</Td></tr>)}</Table>
      <p className="mt-2 text-xs text-slate-500">Base {money(q.breakdown.base_premium)} · age ×{q.breakdown.factors.age} · region ×{q.breakdown.factors.region} · claims ×{q.breakdown.factors.claims_loading} · proration ×{q.breakdown.factors.proration}</p></Card>
    <ErrorBanner error={accept.error ?? issue.error ?? decide.error} />
    {canTransact && ['quoted', 'approved'].includes(q.status) && q.effective_status !== 'expired' && <Button loading={accept.isPending} onClick={() => accept.mutate(undefined as never)}>Accept quote</Button>}
    {canTransact && q.status === 'accepted' && <Button loading={issue.isPending} onClick={() => issue.mutate(undefined as never, { onSuccess: (r) => router.push(`/policies/${r.data.id}`) })}>Issue policy</Button>}
    {q.status === 'issued' && <Link className="text-brand-700 underline" href="/policies">View policies</Link>}
    {q.effective_status === 'expired' && <p className="text-sm text-red-700">This quote has expired. Please request a new one.</p>}
    {me?.role === 'underwriter' && q.status === 'referred' && <Card title="Underwriting decision"><div className="space-y-3">
      <Field label="Reason (recorded in the audit trail)" error={rErr}>{(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      <div className="flex gap-2"><Button loading={decide.isPending} onClick={() => act('approve')}>Approve</Button><Button variant="danger" loading={decide.isPending} onClick={() => act('decline')}>Decline</Button></div></div></Card>}
    {q.uw_reason && <Card title="Underwriter decision"><p className="text-sm"><Badge value={q.uw_decision} /> {q.uw_reason}</p></Card>}
    <Card title="History"><ol className="space-y-1 text-sm">{q.history.map((h: any, i: number) => <li key={i}><Badge value={h.to_status} /> <span className="text-slate-500">{dateTime(h.at)}{h.reason ? ` — ${h.reason}` : ''}</span></li>)}</ol></Card>
  </div>;
}
