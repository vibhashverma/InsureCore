'use client';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Table, Td, Textarea } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, money, titleCase } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

function Decide({ id }: { id: string }) {
  const [reason, setReason] = useState(''); const a = useAction<{ decision: string; reason: string }>(`/endorsements/${id}/decision`);
  return <div className="space-y-2"><Field label="Reason">{(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ErrorBanner error={a.error} />
    <div className="flex gap-2"><Button disabled={reason.trim().length < 3} loading={a.isPending} onClick={() => a.mutate({ decision: 'approve', reason })}>Approve &amp; apply</Button><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => a.mutate({ decision: 'reject', reason })}>Reject</Button></div></div>;
}

export default function Endorsements() {
  const { me } = useAuth(); const { data, isLoading, error } = useApi<any[]>('/endorsements?limit=50');
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Endorsements</h1>
    <Card>{isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No endorsements.</Empty> :
      <Table caption="Endorsements" head={['Policy', 'Type', 'Change', 'Premium change', 'Effective', 'Status', me?.role === 'underwriter' ? 'Decision' : '']}>{data.data.map((e: any) => <tr key={e.id}><Td>{e.policy_number}</Td><Td>{titleCase(e.type)}</Td>
        <Td className="text-xs">{Object.entries(e.change).map(([k, v]) => <div key={k}>{k}: {String(v)}</div>)}</Td><Td>{money(e.premium_delta)}</Td><Td>{dateOnly(e.effective_date)}</Td><Td><Badge value={e.status} /></Td>
        <Td>{me?.role === 'underwriter' && e.status === 'requested' ? <Decide id={e.id} /> : e.decision_reason}</Td></tr>)}</Table>}</Card></div>;
}
