'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ErrorBanner, Field, Input, KV, Loading, Select, Table, Td, Textarea } from '@/components/ui';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateOnly, dateTime, money, titleCase } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

const toB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = rej; r.readAsDataURL(f); });
const UPLOAD_STATES = ['Draft', 'Incomplete', 'Awaiting Evidence', 'Pending Assignment', 'Assigned', 'Under Review', 'Appeal Submitted', 'Appeal Under Review'];

function ReasonAction({ label, path, variant = 'primary', extra, minLen = 5, hint = 'Reason (recorded in the audit trail)' }: { label: string; path: string; variant?: 'primary' | 'danger' | 'secondary'; extra?: Record<string, unknown>; minLen?: number; hint?: string }) {
  const [reason, setReason] = useState(''); const [open, setOpen] = useState(false);
  const a = useAction<any>(path, { idempotent: true });
  if (!open) return <Button variant={variant} onClick={() => setOpen(true)}>{label}</Button>;
  return <div className="w-full max-w-lg space-y-2 rounded-md border border-slate-200 p-3"><Field label={hint} error={reason.length > 0 && reason.trim().length < minLen ? `At least ${minLen} characters` : undefined}>{(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    <ErrorBanner error={a.error} /><div className="flex gap-2"><Button variant={variant} loading={a.isPending} disabled={reason.trim().length < minLen} onClick={() => a.mutate({ ...extra, reason } as any, { onSuccess: () => setOpen(false) })}>{label}</Button><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div></div>;
}

export default function ClaimDetail() {
  const { id } = useParams<{ id: string }>(); const { me } = useAuth();
  const { data, isLoading, error, refetch } = useApi<any>(`/claims/${id}`);
  const officers = useApi<any[]>(me?.role === 'claims_officer' ? '/staff/claims-officers' : null);
  const submit = useAction(`/claims/${id}/submit`, { idempotent: true });
  const assign = useAction<{ officerId: string }>(`/claims/${id}/assign`, { idempotent: true });
  const start = useAction(`/claims/${id}/start-review`, { idempotent: true });
  const close = useAction(`/claims/${id}/close`, { idempotent: true });
  const appealStart = useAction(`/claims/${id}/appeal/start-review`, { idempotent: true });
  const assess = useAction<any>(`/claims/${id}/assessment`, { idempotent: true });
  const [pick, setPick] = useState(''); const [summary, setSummary] = useState(''); const [rec, setRec] = useState('approve');
  const [kind, setKind] = useState(''); const [file, setFile] = useState<File | null>(null); const [up, setUp] = useState<{ busy: boolean; err: unknown }>({ busy: false, err: null });
  if (isLoading) return <Loading />; if (error) return <ErrorBanner error={error} />;
  const c = data!.data; const role = me?.role; const mine = c.assigned_to === me?.id; const customer = role === 'policyholder' || role === 'agent'; const officer = role === 'claims_officer';
  const canUpload = ['policyholder', 'agent', 'claims_officer'].includes(role ?? '') && UPLOAD_STATES.includes(c.status) && (!officer || mine);
  const canSeeDocs = role !== 'finance_officer' && role !== 'administrator';
  const doUpload = async () => {
    if (!file || !kind) return; setUp({ busy: true, err: null });
    try { await api('/documents', { method: 'POST', body: { claimId: id, kind, filename: file.name, contentType: file.type || 'application/octet-stream', contentBase64: await toB64(file) } }); setFile(null); setKind(''); await refetch(); setUp({ busy: false, err: null }); }
    catch (e) { setUp({ busy: false, err: e }); }
  };
  const lastAssess = c.assessments?.[c.assessments.length - 1];
  return <div className="space-y-4">
    <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">Claim {c.number} <Badge value={c.status} /></h1>
    <Card title="Details"><dl className="grid gap-4 sm:grid-cols-4"><KV k="Policy">{c.policy?.number} ({dateOnly(c.policy?.effective_date)} → {dateOnly(c.policy?.expiration_date)})</KV><KV k="Cause">{titleCase(c.cause_code)}</KV><KV k="Loss date">{dateOnly(c.loss_date)}</KV><KV k="Claimed">{money(c.amount_claimed)}</KV>
      {c.approved_amount && <KV k="Approved amount">{money(c.approved_amount)}</KV>}{c.decision && <KV k="Decision"><Badge value={c.decision} /></KV>}{c.rule_version && <KV k="Rule version">{c.rule_version}</KV>}</dl>
      {c.description && <p className="mt-3 text-sm text-slate-700">{c.description}</p>}
      {c.decision_reason && <p className="mt-2 text-sm"><strong>Reason:</strong> {c.decision_reason}</p>}</Card>
    {c.eligibility?.reasons && <Card title="Policy eligibility check (engine)"><p className="text-sm">{c.eligibility.eligible ? <Badge value="eligible" /> : <Badge value="ineligible" />} Payable after deductible and limit: <strong>{money(c.eligibility.payable)}</strong>{c.eligibility.capped_by_limit && ' (capped by limit)'}</p>
      {c.eligibility.reasons.length > 0 && <ul className="mt-1 list-disc pl-5 text-sm text-red-700">{c.eligibility.reasons.map((r: string) => <li key={r}>{titleCase(r.replace(':', ' — '))}</li>)}</ul>}</Card>}
    <Card title="Evidence checklist"><ul className="space-y-1 text-sm">{c.evidence.required.map((k: string) => { const missing = c.evidence.missing.includes(k); return <li key={k} className="flex items-center gap-2"><span aria-hidden>{missing ? '☐' : '☑'}</span><span>{titleCase(k)}</span><Badge value={missing ? 'missing' : 'received'} /></li>; })}</ul>
      {canSeeDocs && c.documents.length > 0 && <div className="mt-3"><Table caption="Documents" head={['Document', 'Kind', 'Version', 'Status', '']}>{c.documents.map((d: any) => <tr key={d.id}><Td>{d.filename}</Td><Td>{titleCase(d.kind)}</Td><Td>v{d.version}</Td><Td><Badge value={d.status} /></Td><Td><Button variant="ghost" onClick={() => download(`/documents/${d.id}/download`, d.filename).catch(() => alert('Not permitted'))}>Download</Button></Td></tr>)}</Table></div>}
      {canUpload && <div className="mt-4 grid gap-3 sm:grid-cols-3"><Field label="Evidence type">{(p) => <Select {...p} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Select…</option>{Array.from(new Set([...c.evidence.required, 'other_evidence'])).map((k: any) => <option key={k} value={k}>{titleCase(k)}</option>)}</Select>}</Field>
        <Field label="File (PDF, PNG, JPEG or text, max 2 MB)">{(p) => <Input {...p} type="file" accept=".pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
        <div className="flex items-end"><Button loading={up.busy} disabled={!file || !kind} onClick={doUpload}>Upload</Button></div></div>}
      <ErrorBanner error={up.err} /></Card>

    <ErrorBanner error={submit.error ?? assign.error ?? start.error ?? close.error ?? appealStart.error ?? assess.error} />
    <Card title="Actions"><div className="flex flex-wrap items-start gap-3">
      {customer && c.status === 'Draft' && <Button loading={submit.isPending} onClick={() => submit.mutate(undefined as never)}>Submit claim</Button>}
      {customer && c.status === 'Incomplete' && <p className="text-sm text-amber-800">Upload the missing evidence above — your claim moves forward automatically.</p>}
      {customer && c.status === 'Rejected' && !c.appeal && <ReasonAction label="Appeal decision" path={`/claims/${id}/appeal`} hint="Why should this decision be reconsidered?" minLen={10} />}
      {officer && c.status === 'Pending Assignment' && <div className="flex items-end gap-2"><Field label="Assign to">{(p) => <Select {...p} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Select officer…</option>{officers.data?.data.map((o: any) => <option key={o.id} value={o.id}>{o.full_name}{o.id === me?.id ? ' (me)' : ''}</option>)}</Select>}</Field>
        <Button loading={assign.isPending} disabled={!pick} onClick={() => assign.mutate({ officerId: pick })}>Assign</Button></div>}
      {officer && mine && c.status === 'Assigned' && <Button loading={start.isPending} onClick={() => start.mutate(undefined as never)}>Start review</Button>}
      {officer && mine && c.status === 'Under Review' && <ReasonAction label="Request more evidence" path={`/claims/${id}/request-evidence`} variant="secondary" hint="What do you need from the claimant?" />}
      {officer && c.status === 'Appeal Submitted' && <Button loading={appealStart.isPending} onClick={() => appealStart.mutate(undefined as never)}>Take appeal for review</Button>}
      {officer && mine && c.status === 'Appeal Under Review' && <><ReasonAction label="Approve appeal" path={`/claims/${id}/appeal/decision`} extra={{ decision: 'approve' }} /><ReasonAction label="Reject appeal" variant="danger" path={`/claims/${id}/appeal/decision`} extra={{ decision: 'reject' }} /></>}
      {officer && mine && c.status === 'Assessment Complete' && <><ReasonAction label="Approve claim" path={`/claims/${id}/decision`} extra={{ decision: 'approve' }} /><ReasonAction label="Reject claim" variant="danger" path={`/claims/${id}/decision`} extra={{ decision: 'reject' }} /></>}
      {officer && mine && ['Rejected', 'Appeal Rejected'].includes(c.status) && <Button variant="secondary" loading={close.isPending} onClick={() => close.mutate(undefined as never)}>Close claim</Button>}
      {!['Draft', 'Incomplete', 'Pending Assignment', 'Assigned', 'Under Review', 'Rejected', 'Assessment Complete', 'Appeal Submitted', 'Appeal Under Review', 'Appeal Rejected'].includes(c.status) || (customer && !['Draft', 'Rejected', 'Incomplete'].includes(c.status)) ? <p className="text-sm text-slate-500">No action is required from you at this stage.</p> : null}
    </div></Card>
    {officer && mine && c.status === 'Under Review' && <Card title="Record assessment"><div className="space-y-3 max-w-xl">
      <Field label="Findings" error={summary.length > 0 && summary.trim().length < 10 ? 'At least 10 characters' : undefined}>{(p) => <Textarea {...p} value={summary} onChange={(e) => setSummary(e.target.value)} />}</Field>
      <Field label="Recommendation">{(p) => <Select {...p} value={rec} onChange={(e) => setRec(e.target.value)}><option value="approve">Recommend approval</option><option value="reject">Recommend rejection</option></Select>}</Field>
      <p className="text-xs text-slate-500">The covered amount is calculated by the rating engine from the policy&apos;s pinned rule version — you cannot type it.</p>
      <Button loading={assess.isPending} disabled={summary.trim().length < 10} onClick={() => assess.mutate({ summary, recommendation: rec })}>Save assessment</Button></div></Card>}
    {c.assessments?.length > 0 && <Card title="Assessment"><p className="text-sm">Covered amount: <strong>{money(lastAssess.covered_amount)}</strong> · Recommendation: <Badge value={lastAssess.recommendation} /></p>{lastAssess.summary && <p className="mt-1 text-sm text-slate-600">{lastAssess.summary}</p>}</Card>}
    {c.appeal && <Card title="Appeal"><p className="text-sm"><Badge value={c.appeal.status} /> {c.appeal.reason}</p>{c.appeal.outcome_reason && <p className="mt-1 text-sm">Outcome: {c.appeal.outcome_reason}</p>}</Card>}
    {c.settlement && <Card title="Settlement"><p className="text-sm">Amount <strong>{money(c.settlement.amount)}</strong> · <Badge value={c.settlement.status} />{c.settlement.paid_at && ` · paid ${dateTime(c.settlement.paid_at)}`}</p></Card>}
    <Card title="Timeline"><ol className="space-y-2 text-sm">{c.timeline.map((t: any) => <li key={t.id} className="border-l-2 border-brand-100 pl-3"><Badge value={t.to_state} /> <span className="text-xs text-slate-500">{dateTime(t.at)} · {titleCase(t.actor_role ?? 'system')}{t.reason ? ` — ${t.reason}` : ''}</span></li>)}</ol></Card>
  </div>;
}
