'use client';
import { useState } from 'react';
import { Badge, Card, Empty, ErrorBanner, Field, Input, Loading, Pager, Table, Td } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { qs, useApi } from '@/lib/hooks';

export default function Audit() {
  const [action, setAction] = useState(''); const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/admin/audit${qs({ action, offset, limit: 20 })}`);
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Audit trail</h1><p className="text-sm text-slate-600">Append-only: the database rejects updates and deletes of audit rows.</p>
    <Card><div className="mb-3 max-w-xs"><Field label="Action starts with (e.g. claim., payment.)">{(p) => <Input {...p} value={action} onChange={(e) => { setAction(e.target.value); setOffset(0); }} />}</Field></div>
      {isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No audit entries.</Empty> :
        <><Table caption="Audit log" head={['When', 'Actor', 'Action', 'Entity', 'Detail', 'Request']}>{data.data.map((a: any) => <tr key={a.id}><Td>{dateTime(a.at)}</Td><Td>{a.actor_role ?? 'system'}</Td><Td><Badge value={a.action} /></Td><Td className="text-xs">{a.entity_type}<br />{a.entity_id?.slice(0, 8)}</Td><Td className="max-w-xs truncate font-mono text-xs">{JSON.stringify(a.detail)}</Td><Td className="font-mono text-xs">{a.request_id?.slice(0, 8)}</Td></tr>)}</Table><Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
