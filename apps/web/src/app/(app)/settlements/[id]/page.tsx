'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ErrorBanner, KV, Loading, Select, Table, Td } from '@/components/ui';
import { api, newKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateTime, money } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { useQueryClient } from '@tanstack/react-query';

export default function SettlementDetail() {
  const { id } = useParams<{ id: string }>(); const { me } = useAuth(); const qc = useQueryClient();
  const { data, isLoading, error } = useApi<any>(`/settlements/${id}`);
  const approve = useAction(`/settlements/${id}/approve`, { idempotent: true });
  const reconcile = useAction(`/settlements/${id}/reconcile`, { idempotent: true });
  const sync = useAction(`/settlements/${id}/sync-provider`);
  const [payKey, setPayKey] = useState(newKey); // stable across retries of the SAME intent; regenerated only after a final result
  const [state, setState] = useState<{ busy: boolean; err: unknown; msg: string }>({ busy: false, err: null, msg: '' });
  const [behavior, setBehavior] = useState('ok');
  if (isLoading) return <Loading />; if (error) return <ErrorBanner error={error} />;
  const s = data!.data; const fin = me?.role === 'finance_officer'; const inflight = s.attempts.find((a: any) => a.status === 'pending' || a.status === 'initiated');
  const pay = async () => {
    setState({ busy: true, err: null, msg: '' });
    try {
      const r = await api(`/settlements/${id}/pay`, { method: 'POST', idempotencyKey: payKey });
      setState({ busy: false, err: null, msg: r.status === 'unknown' ? 'The provider did not answer. Press "Pay" again — the same Idempotency-Key makes the retry safe.' : 'Payout submitted to the sandbox provider.' });
    } catch (e: any) { setState({ busy: false, err: e, msg: '' }); if (e.status === 402) setPayKey(newKey()); }
    void qc.invalidateQueries();
  };
  const deliver = async (outcome: string, duplicate = false) => { try { await api(`/sandbox/payments/${inflight.provider_ref}/deliver`, { method: 'POST', body: { outcome, duplicate } }); } catch (e) { setState({ busy: false, err: e, msg: '' }); } void qc.invalidateQueries(); };
  return <div className="space-y-4">
    <h1 className="flex items-center gap-2 text-2xl font-semibold">Settlement for {s.claim_number} <Badge value={s.status} /></h1>
    <Card title="Summary"><dl className="grid gap-4 sm:grid-cols-4"><KV k="Amount">{money(s.amount)}</KV><KV k="Created">{dateTime(s.created_at)}</KV><KV k="Paid">{dateTime(s.paid_at)}</KV><KV k="Reconciled">{dateTime(s.reconciled_at)}</KV></dl>
      <p className="mt-2 text-xs text-slate-500">The amount is fixed by the approved claim assessment and cannot be edited. Payments use a <strong>SANDBOX</strong> provider — no real money moves.</p></Card>
    <ErrorBanner error={state.err ?? approve.error ?? reconcile.error ?? sync.error} />
    {state.msg && <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{state.msg}</p>}
    {fin && <Card title="Actions"><div className="flex flex-wrap gap-2">
      {s.status === 'pending' && <Button loading={approve.isPending} onClick={() => approve.mutate(undefined as never)}>Approve settlement</Button>}
      {['approved', 'failed', 'payment_pending'].includes(s.status) && <Button loading={state.busy} onClick={pay}>{s.status === 'failed' ? 'Retry payout (new attempt)' : 'Pay (sandbox)'}</Button>}
      {inflight && <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate(undefined as never)}>Sync provider status</Button>}
      {s.status === 'paid' && <Button loading={reconcile.isPending} onClick={() => reconcile.mutate(undefined as never)}>Reconcile &amp; close claim</Button>}</div>
      <p className="mt-2 text-xs text-slate-500">Double-clicking or retrying cannot produce a second payment: one in-flight payout per settlement, enforced in the database.</p></Card>}
    {fin && inflight?.provider_ref && <Card title="Sandbox provider simulator">
      <p className="mb-2 text-sm text-slate-600">Simulates the payment provider calling our signed webhook.</p><div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => deliver('succeeded')}>Deliver “succeeded”</Button><Button variant="secondary" onClick={() => deliver('succeeded', true)}>Deliver “succeeded” twice (duplicate)</Button><Button variant="secondary" onClick={() => deliver('failed')}>Deliver “failed”</Button></div>
      <div className="mt-3 flex items-end gap-2"><div className="w-48"><label htmlFor="bh" className="mb-1 block text-sm font-medium">Next-call provider behaviour</label><Select id="bh" value={behavior} onChange={(e) => setBehavior(e.target.value)}>{['ok', 'timeout', 'decline', 'error'].map((b) => <option key={b}>{b}</option>)}</Select></div>
        <Button variant="ghost" onClick={() => api('/sandbox/behavior', { method: 'POST', body: { behavior } })}>Apply</Button></div></Card>}
    <Card title="Payment attempts">{s.attempts.length === 0 ? <p className="text-sm text-slate-500">No attempts yet.</p> : <Table caption="Payment attempts" head={['#', 'Status', 'Provider ref', 'Amount', 'Error', 'Updated']}>{s.attempts.map((a: any) => <tr key={a.id}><Td>{a.attempt_no}</Td><Td><Badge value={a.status} /></Td><Td className="font-mono text-xs">{a.provider_ref ?? '—'}</Td><Td>{money(a.amount)}</Td><Td>{a.error ?? ''}</Td><Td>{dateTime(a.updated_at)}</Td></tr>)}</Table>}</Card>
  </div>;
}
