'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge, Card, ErrorBanner, KV, Loading, Table, Td } from '@/components/ui';
import { money, titleCase } from '@/lib/format';
import { useApi } from '@/lib/hooks';

export default function ProductPage() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useApi<any>(`/products/${id}`);
  if (isLoading) return <Loading />;
  if (error) return <div className="p-6"><ErrorBanner error={error} /></div>;
  const p = data!.data;
  return <div className="mx-auto max-w-4xl space-y-4 p-6">
    <Link href="/" className="text-sm text-brand-700 underline">← All products</Link>
    <h1 className="flex items-center gap-2 text-2xl font-semibold">{p.name} <Badge value={p.category} /></h1>
    <p className="text-slate-600">{p.description}</p>
    <Card title="Key facts"><dl className="grid gap-4 sm:grid-cols-3"><KV k="Base premium">{money(p.base_premium)}</KV><KV k="Eligible ages">{p.min_age}–{p.max_age}</KV><KV k="Underwriting">{p.requires_underwriting ? 'Always reviewed' : 'Automatic when eligible'}</KV></dl></Card>
    <Card title="Coverage"><Table caption="Coverages" head={['Coverage', 'Limit range', 'Default deductible', 'Required']}>
      {p.coverages.map((c: any) => <tr key={c.id}><Td><div className="font-medium">{c.name}</div><div className="text-xs text-slate-500">{c.description}</div></Td><Td>{money(c.min_limit)} – {money(c.max_limit)}</Td><Td>{money(c.default_deductible)}</Td><Td>{c.mandatory ? 'Yes' : 'Optional'}</Td></tr>)}</Table></Card>
    <Card title="Exclusions (not covered)"><ul className="list-disc pl-5 text-sm">{p.exclusions.map((e: any) => <li key={e.id}><strong>{titleCase(e.cause_code)}</strong> — {e.description}</li>)}</ul></Card>
    <Link href={`/estimate?product=${p.id}`} className="inline-block rounded-md bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700">Get an estimate</Link></div>;
}
