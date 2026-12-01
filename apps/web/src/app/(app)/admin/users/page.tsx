'use client';
import { useState } from 'react';
import { z } from 'zod';
import { Badge, Button, Card, ErrorBanner, Field, Input, Loading, Pager, Select, Table, Td } from '@/components/ui';
import { titleCase, validate } from '@/lib/format';
import { useAction, useApi, qs } from '@/lib/hooks';

const ROLES = ['policyholder', 'agent', 'underwriter', 'claims_officer', 'finance_officer', 'administrator'];
const schema = z.object({ email: z.string().email('Valid email required'), fullName: z.string().min(2, 'Name required'), password: z.string().min(10, 'At least 10 characters'), role: z.enum(ROLES as [string, ...string[]]) });

export default function Users() {
  const [offset, setOffset] = useState(0); const { data, isLoading, error } = useApi<any[]>(`/admin/users${qs({ offset, limit: 10 })}`);
  const create = useAction<any>('/admin/users'); const patch = useAction<any>((b: any) => `/admin/users/${b.id}`, { method: 'PATCH' });
  const [f, setF] = useState({ email: '', fullName: '', password: '', role: 'policyholder' }); const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = (e: React.FormEvent) => { e.preventDefault(); const v = validate(schema, f); if (!v.ok) { setErrs(v.errors); return; } setErrs({}); create.mutate(v.value, { onSuccess: () => setF({ email: '', fullName: '', password: '', role: 'policyholder' }) }); };
  return <div className="space-y-4"><h1 className="text-2xl font-semibold">Users &amp; roles</h1>
    <Card title="Create user"><form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-5" aria-label="Create user">
      <Field label="Email" error={errs.email}>{(p) => <Input {...p} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
      <Field label="Full name" error={errs.fullName}>{(p) => <Input {...p} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />}</Field>
      <Field label="Initial password" error={errs.password}>{(p) => <Input {...p} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
      <Field label="Role">{(p) => <Select {...p} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}</Select>}</Field>
      <div className="flex items-end"><Button type="submit" loading={create.isPending}>Create</Button></div></form><div className="mt-2"><ErrorBanner error={create.error} /></div></Card>
    <Card>{isLoading ? <Loading /> : error ? <ErrorBanner error={error} /> : <><ErrorBanner error={patch.error} /><Table caption="Users" head={['Name', 'Email', 'Role', 'Status', '']}>{data!.data.map((u: any) => <tr key={u.id}><Td>{u.full_name}</Td><Td>{u.email}</Td>
      <Td><Select aria-label={`Role for ${u.full_name}`} value={u.role} onChange={(e) => patch.mutate({ id: u.id, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}</Select></Td>
      <Td><Badge value={u.active ? 'active' : 'disabled'} /></Td><Td><Button variant="secondary" onClick={() => patch.mutate({ id: u.id, active: !u.active })}>{u.active ? 'Deactivate' : 'Activate'}</Button></Td></tr>)}</Table><Pager page={data!.page} onChange={setOffset} /></>}</Card></div>;
}
