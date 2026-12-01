'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, Empty, ErrorBanner, Loading, Pager, Select, Table, Td } from '@/components/ui';
import { dateTime, money } from '@/lib/format';
import { qs, useApi } from '@/lib/hooks';

export default function Settlements() {
  const [status, setStatus] = useState(''); const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/settlements${qs({ status, offset, limit: 10 })}`);
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Settlements</h1>
    <Card><div className="mb-3 w-56"><label htmlFor="ss" className="mb-1 block text-sm font-medium">Status</label><Select id="ss" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">All</option>{['pending', 'approved', 'payment_pending', 'paid', 'failed', 'reconciled'].map((s) => <option key={s}>{s}</option>)}</Select></div>
      {isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No settlements.</Empty> :
        <><Table caption="Settlements" head={['Claim', 'Amount', 'Status', 'Created', '']}>{data.data.map((s: any) => <tr key={s.id}><Td>{s.claim_number}</Td><Td>{money(s.amount)}</Td><Td><Badge value={s.status} /></Td><Td>{dateTime(s.created_at)}</Td><Td><Link className="text-brand-700 underline" href={`/settlements/${s.id}`}>Open</Link></Td></tr>)}</Table><Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
