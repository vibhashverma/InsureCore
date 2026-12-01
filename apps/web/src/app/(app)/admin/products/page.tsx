'use client';
import { useState } from 'react';
import { z } from 'zod';
import { Badge, Button, Card, ErrorBanner, Field, Input, Loading, Table, Td } from '@/components/ui';
import { money, validate } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';

const schema = z.object({ code: z.string().regex(/^[A-Z0-9-]{3,20}$/, 'Upper-case letters, digits, dashes (3–20)'), name: z.string().min(2, 'Required'), category: z.string().min(2, 'Required'),
  description: z.string().min(2, 'Required'), basePremium: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'e.g. 150.00') });

export default function Products() {
  const products = useApi<any[]>('/products'); const rules = useApi<any[]>('/rules');
  const create = useAction<any>('/admin/products'); const patch = useAction<any>((b: any) => `/admin/products/${b.id}`, { method: 'PATCH' });
  const [f, setF] = useState({ code: '', name: '', category: '', description: '', basePremium: '' }); const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = (e: React.FormEvent) => { e.preventDefault(); const v = validate(schema, f); if (!v.ok) { setErrs(v.errors); return; } setErrs({}); create.mutate({ ...v.value, minAge: 18, maxAge: 75, requiresUnderwriting: false }); };
  if (products.isLoading) return <Loading />;
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Products &amp; rating rules</h1>
    <Card title="Rating / eligibility rule versions"><p className="mb-2 text-sm text-slate-600">Rules are versioned in the premium service (code-owner reviewed in Git). Each quote and policy keeps the version it was priced with.</p>
      <Table caption="Rule versions" head={['Version', 'Effective from', 'Status', 'Notes']}>{rules.data?.data.map((r: any) => <tr key={r.version}><Td>{r.version}</Td><Td>{r.effective_from?.slice(0, 10)}</Td><Td><Badge value={r.status} /></Td><Td>{r.notes}</Td></tr>)}</Table></Card>
    <Card title="Add product"><form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-6" aria-label="Add product">
      {(['code', 'name', 'category', 'description', 'basePremium'] as const).map((k) => <Field key={k} label={k === 'basePremium' ? 'Base premium' : k[0].toUpperCase() + k.slice(1)} error={errs[k]}>{(p) => <Input {...p} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>)}
      <div className="flex items-end"><Button type="submit" loading={create.isPending}>Add</Button></div></form><div className="mt-2"><ErrorBanner error={create.error} /></div>
      <p className="mt-2 text-xs text-slate-500">Coverage definitions for new products are added via migrations/seed (limitation: no coverage editor in the UI).</p></Card>
    <Card title="Catalog"><ErrorBanner error={patch.error} /><Table caption="Products" head={['Code', 'Name', 'Base premium', 'Coverages', '']}>{products.data?.data.map((p: any) => <tr key={p.id}><Td>{p.code}</Td><Td>{p.name}</Td><Td>{money(p.base_premium)}</Td><Td>{p.coverages.length}</Td><Td><Button variant="secondary" onClick={() => patch.mutate({ id: p.id, active: false })}>Deactivate</Button></Td></tr>)}</Table></Card></div>;
}
