'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, Empty, ErrorBanner, Loading, Pager, Table, Td } from '@/components/ui';
import { dateOnly, money } from '@/lib/format';
import { qs, useApi } from '@/lib/hooks';

export default function Policies() {
  const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/policies${qs({ offset, limit: 10 })}`);
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Policies</h1>
    <Card>{isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No policies yet.</Empty> :
      <><Table caption="Policies" head={['Policy', 'Product', 'Term', 'Premium', 'Status', '']}>{data.data.map((p: any) => <tr key={p.id}><Td>{p.number}</Td><Td>{p.product_name}</Td><Td>{dateOnly(p.effective_date)} → {dateOnly(p.expiration_date)}</Td><Td>{money(p.premium)}</Td><Td><Badge value={p.effective_status} /></Td><Td><Link className="text-brand-700 underline" href={`/policies/${p.id}`}>Open</Link></Td></tr>)}</Table><Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
