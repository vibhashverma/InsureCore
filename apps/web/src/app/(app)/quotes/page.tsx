'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Pager, Select, Table, Td } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, money } from '@/lib/format';
import { qs, useApi } from '@/lib/hooks';

export default function Quotes() {
  const { me } = useAuth(); const [status, setStatus] = useState(me?.role === 'underwriter' ? 'referred' : ''); const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/quotes${qs({ status, offset, limit: 10 })}`);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-semibold">{me?.role === 'underwriter' ? 'Application queue' : 'Quotes'}</h1>
      {['policyholder', 'agent'].includes(me?.role ?? '') && <Link href="/quotes/new"><Button>New quote</Button></Link>}</div>
    <Card><div className="mb-3 max-w-xs"><label className="mb-1 block text-sm font-medium" htmlFor="qs">Status</label>
      <Select id="qs" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">All</option>{['quoted', 'referred', 'approved', 'accepted', 'issued', 'declined', 'expired'].map((s) => <option key={s}>{s}</option>)}</Select></div>
      {isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No quotes match.</Empty> :
        <><Table caption="Quotes" head={['Quote', 'Product', 'Term', 'Premium', 'Status', '']}>{data.data.map((q: any) => <tr key={q.id}><Td>{q.number}</Td><Td>{q.product_name}</Td><Td>{dateOnly(q.term_start)} → {dateOnly(q.term_end)}</Td><Td>{money(q.premium)}</Td><Td><Badge value={q.effective_status} /></Td><Td><Link className="text-brand-700 underline" href={`/quotes/${q.id}`}>Open</Link></Td></tr>)}</Table>
          <Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
