'use client';
import { Badge, Card, ErrorBanner, Loading, Stat, Table, Td } from '@/components/ui';
import { money, titleCase } from '@/lib/format';
import { useApi } from '@/lib/hooks';

function Bars({ data, label }: { data: Record<string, number>; label: string }) {
  const max = Math.max(1, ...Object.values(data));
  return <figure><figcaption className="mb-2 text-sm font-medium">{label}</figcaption><ul className="space-y-1">{Object.entries(data).map(([k, v]) => <li key={k} className="flex items-center gap-2 text-xs"><span className="w-32 truncate">{titleCase(k)}</span>
    <span className="h-3 rounded bg-brand-500" style={{ width: `${(v / max) * 60}%` }} role="presentation" /><span>{v}</span></li>)}</ul></figure>;
}

export default function Analytics() {
  const { data, isLoading, error } = useApi<any>('/reports/analytics'); const summary = useApi<any>('/reports/summary');
  if (isLoading) return <Loading />;
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Analytics &amp; reporting</h1>
    {error ? <ErrorBanner error={error} /> : data && (() => { const a = data.data; return <>
      <p role="note" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{a.disclaimer}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Claims analysed" value={a.totals.claims} /><Stat label="Total claimed" value={money(a.totals.total_claimed)} /><Stat label="Total approved" value={money(a.totals.total_approved)} /><Stat label="Median hours to decision" value={a.processing_times.submit_to_decision.median_hours ?? '—'} /></div>
      <div className="grid gap-4 md:grid-cols-2"><Card><Bars data={a.volumes.by_status} label="Claims by status" /></Card><Card><Bars data={a.volumes.by_product} label="Claims by product" /></Card><Card><Bars data={a.volumes.by_region} label="Claims by region" /></Card><Card><Bars data={a.volumes.by_month} label="Claims by month" /></Card></div>
      <Card title="Processing bottlenecks (open claims)">{a.bottlenecks.length === 0 ? <p className="text-sm text-slate-500">No open claims.</p> : <Table caption="Bottlenecks" head={['State', 'Open claims', 'Mean age (h)', 'Max age (h)']}>{a.bottlenecks.map((b: any) => <tr key={b.state}><Td>{b.state}</Td><Td>{b.open_claims}</Td><Td>{b.mean_age_hours}</Td><Td>{b.max_age_hours}</Td></tr>)}</Table>}</Card>
      <Card title="Anomaly indicators (for human review — not decisions)">{a.anomaly_indicators.length === 0 ? <p className="text-sm text-slate-500">None flagged.</p> : <Table caption="Anomalies" head={['Reference', 'Product', 'Indicator', 'Score', 'Amount']}>{a.anomaly_indicators.slice(0, 15).map((x: any) => <tr key={x.claim_ref + x.indicator}><Td className="font-mono text-xs">{x.claim_ref.slice(0, 8)}</Td><Td>{x.product}</Td><Td><Badge value={x.indicator} /></Td><Td>{x.score ?? '—'}</Td><Td>{money(x.amount_claimed)}</Td></tr>)}</Table>}</Card>
      <Card title="Risk report by product"><Table caption="Risk report" head={['Product', 'Claims', 'Approval rate', 'Avg claim', 'Approved ÷ claimed', 'Anomaly share']}>{a.risk_report.map((r: any) => <tr key={r.product}><Td>{r.product}</Td><Td>{r.claims}</Td><Td>{r.approval_rate ?? '—'}</Td><Td>{money(r.avg_claim_amount)}</Td><Td>{r.approved_to_claimed_ratio ?? '—'}</Td><Td>{r.anomaly_share}</Td></tr>)}</Table></Card></>; })()}
    {summary.data && <Card title="Operational summary"><pre className="overflow-x-auto text-xs">{JSON.stringify(summary.data.data, null, 2)}</pre></Card>}</div>;
}
