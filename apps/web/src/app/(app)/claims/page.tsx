'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Pager, Select, Table, Td } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, money, titleCase } from '@/lib/format';
import { qs, useApi } from '@/lib/hooks';

const STATES = ['Draft', 'Incomplete', 'Pending Assignment', 'Assigned', 'Under Review', 'Awaiting Evidence', 'Assessment Complete', 'Approved', 'Rejected', 'Appeal Submitted', 'Appeal Under Review', 'Settlement Pending', 'Payment Pending', 'Payment Failed', 'Reconciliation Pending', 'Closed'];

export default function Claims() {
  const { me } = useAuth(); const [status, setStatus] = useState(''); const [mine, setMine] = useState(false); const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useApi<any[]>(`/claims${qs({ status, offset, limit: 10, assignedToMe: mine ? 'true' : '' })}`);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-semibold">{me?.role === 'claims_officer' ? 'Claims queue' : 'Claims'}</h1>
      {['policyholder', 'agent'].includes(me?.role ?? '') && <Link href="/claims/new"><Button>Submit a claim</Button></Link>}</div>
    <Card><div className="mb-3 flex flex-wrap items-end gap-4"><div className="w-56"><label htmlFor="cs" className="mb-1 block text-sm font-medium">Status</label>
      <Select id="cs" value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}><option value="">All</option>{STATES.map((s) => <option key={s}>{s}</option>)}</Select></div>
      {me?.role === 'claims_officer' && <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); setOffset(0); }} /> Assigned to me</label>}</div>
      {isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No claims match.</Empty> :
        <><Table caption="Claims" head={['Claim', 'Policy', 'Cause', 'Loss date', 'Claimed', 'Status', '']}>{data.data.map((c: any) => <tr key={c.id}><Td>{c.number}</Td><Td>{c.policy_number}</Td><Td>{titleCase(c.cause_code)}</Td><Td>{dateOnly(c.loss_date)}</Td><Td>{money(c.amount_claimed)}</Td><Td><Badge value={c.status} /></Td><Td><Link className="text-brand-700 underline" href={`/claims/${c.id}`}>Open</Link></Td></tr>)}</Table>
          <Pager page={data.page} onChange={setOffset} /></>}</Card></div>;
}
