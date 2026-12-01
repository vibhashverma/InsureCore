'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Empty, ErrorBanner, Field, Input, Loading, Pager, Table, Td } from '@/components/ui';
import { qs, useApi } from '@/lib/hooks';

export default function Customers() {
  const [search, setSearch] = useState(''); const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/customers${qs({ search, offset, limit: 10 })}`);
  return <div className="space-y-4"><div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">My customers</h1><Link href="/quotes/new"><Button>New quote</Button></Link></div>
    <Card><div className="mb-3 max-w-sm"><Field label="Search by name or email">{(p) => <Input {...p} type="search" value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} />}</Field></div>
      {isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No customers found.</Empty> :
        <><Table caption="Customers" head={['Name', 'Email', 'Region']}>{data.data.map((c: any) => <tr key={c.id}><Td>{c.full_name}</Td><Td>{c.email}</Td><Td>{c.region ?? '—'}</Td></tr>)}</Table><Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
