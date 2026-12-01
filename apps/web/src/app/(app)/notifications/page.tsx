'use client';
import { Badge, Card, Empty, ErrorBanner, Loading } from '@/components/ui';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/hooks';

export default function Notifications() {
  const { data, isLoading, error } = useApi<any[]>('/notifications');
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Notifications</h1><p className="text-sm text-slate-600">Email and SMS are delivered through a <strong>sandbox</strong> provider; they appear here for demonstration.</p>
    <Card>{isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>No notifications yet.</Empty> :
      <ul className="divide-y divide-slate-100">{data.data.map((n: any) => <li key={n.id} className="py-2"><p className="flex items-center gap-2 text-sm font-medium">{n.subject} <Badge value={n.channel} /><Badge value={n.status} /></p><p className="text-sm text-slate-600">{n.body}</p><p className="text-xs text-slate-400">{dateTime(n.created_at)}</p></li>)}</ul>}</Card></div>;
}
