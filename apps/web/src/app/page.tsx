'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Table, Td } from '@/components/ui';
import { money, titleCase } from '@/lib/format';
import { useApi } from '@/lib/hooks';

export default function Landing() {
  const { data, isLoading, error } = useApi<any[]>('/products');
  const [cmp, setCmp] = useState<string[]>([]);
  const toggle = (id: string) => setCmp((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-3)));
  const compared = data?.data.filter((p) => cmp.includes(p.id)) ?? [];
  return <div className="min-h-screen">
    <a href="#catalog" className="skip-link">Skip to products</a>
    <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
      <span className="text-lg font-bold text-brand-700">InsureCore</span>
      <nav aria-label="Main" className="flex items-center gap-3 text-sm"><Link href="/estimate" className="hover:underline">Get an estimate</Link><Link href="/login" className="rounded-md bg-brand-600 px-3 py-2 font-medium text-white hover:bg-brand-700">Sign in</Link></nav></header>
    <section className="bg-gradient-to-br from-brand-700 to-brand-500 px-6 py-16 text-white"><div className="mx-auto max-w-5xl">
      <h1 className="text-4xl font-bold tracking-tight">Insurance that is quick to quote and fair to claim.</h1>
      <p className="mt-3 max-w-2xl text-brand-100">Get a transparent premium in minutes, manage your policy online, and track every step of a claim — from evidence to settlement.</p>
      <div className="mt-6 flex gap-3"><Link href="/estimate" className="rounded-md bg-white px-4 py-2 font-medium text-brand-700">Get a quote estimate</Link><a href="#catalog" className="rounded-md border border-white/60 px-4 py-2 font-medium">Browse products</a></div>
      <p className="mt-6 text-xs text-brand-100">Educational demo: synthetic data and sandbox integrations only. Not an offer of insurance.</p></div></section>
    <main id="catalog" className="mx-auto max-w-5xl space-y-6 px-6 py-10">
      <h2 className="text-2xl font-semibold">Products</h2>
      {isLoading && <Loading />}<ErrorBanner error={error} />
      {data && data.data.length === 0 && <Empty>No products are available right now.</Empty>}
      <div className="grid gap-4 md:grid-cols-2">{data?.data.map((p) => <Card key={p.id} title={<span className="flex items-center gap-2">{p.name}<Badge value={p.category} /></span>}
        actions={<label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={cmp.includes(p.id)} onChange={() => toggle(p.id)} aria-label={`Compare ${p.name}`} /> Compare</label>}>
        <p className="text-sm text-slate-600">{p.description}</p>
        <p className="mt-2 text-sm">From <strong>{money(p.base_premium)}</strong> base · ages {p.min_age}–{p.max_age}{p.requires_underwriting && ' · underwriter reviewed'}</p>
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-600">{p.coverages.map((c: any) => <li key={c.id}>{c.name}: up to {money(c.max_limit)}</li>)}</ul>
        <div className="mt-3 flex gap-2"><Link href={`/products/${p.id}`}><Button variant="secondary">Coverage details</Button></Link><Link href={`/estimate?product=${p.id}`}><Button>Get estimate</Button></Link></div></Card>)}</div>
      {compared.length >= 2 && <Card title="Coverage comparison"><Table caption="Product comparison" head={['', ...compared.map((p) => p.name)]}>
        <tr><Td className="font-medium">Base premium</Td>{compared.map((p) => <Td key={p.id}>{money(p.base_premium)}</Td>)}</tr>
        <tr><Td className="font-medium">Eligible ages</Td>{compared.map((p) => <Td key={p.id}>{p.min_age}–{p.max_age}</Td>)}</tr>
        <tr><Td className="font-medium">Underwriting</Td>{compared.map((p) => <Td key={p.id}>{p.requires_underwriting ? 'Always reviewed' : 'Instant when eligible'}</Td>)}</tr>
        <tr><Td className="font-medium">Coverages</Td>{compared.map((p) => <Td key={p.id}>{p.coverages.map((c: any) => <div key={c.id}>{c.name} (≤ {money(c.max_limit)})</div>)}</Td>)}</tr>
        <tr><Td className="font-medium">Exclusions</Td>{compared.map((p) => <Td key={p.id}>{p.exclusions.map((e: any) => <div key={e.cause_code}>{titleCase(e.cause_code)}</div>)}</Td>)}</tr></Table></Card>}
      {cmp.length === 1 && <p className="text-sm text-slate-500">Select one more product to compare.</p>}
    </main></div>;
}
