'use client';
import { Badge, Button, Card, ErrorBanner, Loading, Stat, Table, Td } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

export default function Jobs() {
  const { data, isLoading, error } = useApi<any>('/admin/jobs'); const requeue = useAction<{ id?: number }>('/admin/jobs/requeue-failed');
  if (isLoading) return <Loading />; if (error) return <ErrorBanner error={error} />;
  const j = data!.data;
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Jobs &amp; platform health</h1>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{j.byStatus.map((s: any) => <Stat key={s.status} label={`Jobs ${s.status}`} value={s.n} />)}</div>
    <Card title="Failed jobs (dead-letter)" actions={j.failed.length > 0 && <Button loading={requeue.isPending} onClick={() => requeue.mutate({})}>Requeue all</Button>}>
      <ErrorBanner error={requeue.error} />{j.failed.length === 0 ? <p className="text-sm text-slate-500">No failed jobs.</p> : <Table caption="Failed jobs" head={['ID', 'Type', 'Attempts', 'Last error', 'Updated', '']}>{j.failed.map((f: any) => <tr key={f.id}><Td>{f.id}</Td><Td><Badge value={f.type} /></Td><Td>{f.attempts}</Td><Td className="text-xs">{f.last_error}</Td><Td>{dateTime(f.updated_at)}</Td><Td><Button variant="secondary" onClick={() => requeue.mutate({ id: Number(f.id) })}>Requeue</Button></Td></tr>)}</Table>}</Card>
    <p className="text-sm text-slate-600">Liveness: <code>/health</code> · Readiness: <code>/ready</code> · Metrics: <code>/metrics</code> on the API service.</p></div>;
}
