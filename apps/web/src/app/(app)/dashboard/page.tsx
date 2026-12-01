'use client';
import Link from 'next/link';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Stat, Table, Td } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dateOnly, money, titleCase } from '@/lib/format';
import { useApi } from '@/lib/hooks';

const sum = (rows: any[] | undefined, pred: (r: any) => boolean = () => true) => (rows ?? []).filter(pred).reduce((a, r) => a + r.n, 0);

function Queue({ title, path, cols, row, href, empty }: { title: string; path: string; cols: string[]; row: (r: any) => React.ReactNode[]; href: (r: any) => string; empty: string }) {
  const { data, isLoading, error } = useApi<any[]>(path);
  return <Card title={title}>{isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : !data?.data.length ? <Empty>{empty}</Empty> :
    <Table caption={title} head={[...cols, '']}>{data.data.map((r) => <tr key={r.id}>{row(r).map((c, i) => <Td key={i}>{c}</Td>)}<Td><Link className="text-brand-700 underline" href={href(r)}>Open</Link></Td></tr>)}</Table>}</Card>;
}

export default function Dashboard() {
  const { me } = useAuth();
  const summary = useApi<any>('/reports/summary');
  if (!me) return null;
  const s = summary.data?.data;
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Welcome, {me.fullName.split(' ')[0]}</h1>
    {summary.error && <ErrorBanner error={summary.error} />}
    {s && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {['policyholder', 'agent', 'underwriter', 'administrator'].includes(me.role) && <><Stat label="Quotes" value={sum(s.quotes)} /><Stat label="Active policies" value={sum(s.policies, (r) => r.status === 'active')} /></>}
      {['policyholder', 'agent', 'claims_officer', 'finance_officer', 'administrator'].includes(me.role) && <><Stat label="Claims" value={sum(s.claims)} /><Stat label="Open claims" value={sum(s.claims, (r) => !['Closed', 'Rejected', 'Draft'].includes(r.status))} /></>}
      {s.settlements?.length > 0 && <><Stat label="Settlements" value={sum(s.settlements)} /><Stat label="Paid out" value={money(s.settlements.filter((r: any) => ['paid', 'reconciled'].includes(r.status)).reduce((a: number, r: any) => a + Number(r.amount), 0).toFixed(2))} /></>}
    </div>}
    {me.role === 'policyholder' && <><div className="flex flex-wrap gap-2"><Link href="/quotes/new"><Button>Get a new quote</Button></Link><Link href="/claims/new"><Button variant="secondary">Submit a claim</Button></Link></div>
      <Queue title="My policies" path="/policies?limit=5" cols={['Policy', 'Product', 'Term', 'Status']} href={(r) => `/policies/${r.id}`} empty="No policies yet. Get a quote to begin."
        row={(r) => [r.number, r.product_name, `${dateOnly(r.effective_date)} → ${dateOnly(r.expiration_date)}`, <Badge key="s" value={r.effective_status} />]} />
      <Queue title="My recent claims" path="/claims?limit=5" cols={['Claim', 'Cause', 'Claimed', 'Status']} href={(r) => `/claims/${r.id}`} empty="You have no claims."
        row={(r) => [r.number, titleCase(r.cause_code), money(r.amount_claimed), <Badge key="s" value={r.status} />]} /></>}
    {me.role === 'agent' && <><div className="flex flex-wrap gap-2"><Link href="/quotes/new"><Button>New quote for a customer</Button></Link><Link href="/customers"><Button variant="secondary">My customers</Button></Link></div>
      <Queue title="Recent quotes" path="/quotes?limit=6" cols={['Quote', 'Product', 'Premium', 'Status']} href={(r) => `/quotes/${r.id}`} empty="No quotes yet."
        row={(r) => [r.number, r.product_name, money(r.premium), <Badge key="s" value={r.effective_status} />]} /></>}
    {me.role === 'underwriter' && <><Queue title="Referred applications awaiting your decision" path="/quotes?status=referred&limit=10" cols={['Quote', 'Product', 'Premium', 'Referral reasons']} href={(r) => `/quotes/${r.id}`} empty="Queue is empty — nothing awaiting review."
      row={(r) => [r.number, r.product_name, money(r.premium), (r.eligibility?.reasons ?? []).map(titleCase).join(', ')]} />
      <Queue title="Pending endorsements" path="/endorsements?status=requested&limit=10" cols={['Policy', 'Type', 'Premium change', 'Effective']} href={() => '/endorsements'} empty="No pending endorsements."
        row={(r) => [r.policy_number, titleCase(r.type), money(r.premium_delta), dateOnly(r.effective_date)]} /></>}
    {me.role === 'claims_officer' && <><Queue title="Claims queue (unassigned or assigned to you)" path="/claims?limit=10" cols={['Claim', 'Cause', 'Claimed', 'Status']} href={(r) => `/claims/${r.id}`} empty="Queue is empty."
      row={(r) => [r.number, titleCase(r.cause_code), money(r.amount_claimed), <Badge key="s" value={r.status} />]} /></>}
    {me.role === 'finance_officer' && <Queue title="Settlements" path="/settlements?limit=10" cols={['Claim', 'Amount', 'Status']} href={(r) => `/settlements/${r.id}`} empty="No settlements yet."
      row={(r) => [r.claim_number, money(r.amount), <Badge key="s" value={r.status} />]} />}
    {me.role === 'administrator' && <div className="flex flex-wrap gap-2"><Link href="/admin/users"><Button variant="secondary">Users</Button></Link><Link href="/admin/analytics"><Button variant="secondary">Analytics</Button></Link><Link href="/admin/audit"><Button variant="secondary">Audit trail</Button></Link><Link href="/admin/jobs"><Button variant="secondary">Jobs &amp; health</Button></Link></div>}
  </div>;
}
