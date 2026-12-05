'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Card, ErrorBanner, Field, Input } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { validate } from '@/lib/format';
import { loginSchema } from '@/lib/schemas';

const DEMO = [['Policyholder', 'holder@insurecore.test'], ['Agent', 'agent@insurecore.test'], ['Underwriter', 'uw@insurecore.test'], ['Claims officer', 'claims@insurecore.test'], ['Finance', 'finance@insurecore.test'], ['Admin', 'admin@insurecore.test']];

export default function Login() {
  const { login } = useAuth(); const router = useRouter();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({}); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const v = validate(loginSchema, { email, password }); if (!v.ok) { setErrors(v.errors); return; } setErrors({});
    setBusy(true);
    try { await login(v.value.email, v.value.password); router.replace('/dashboard'); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
    <Link href="/" className="text-center text-2xl font-bold text-brand-700">InsureCore</Link>
    <Card title="Sign in"><form onSubmit={submit} noValidate className="space-y-3" aria-label="Sign in">
      <Field label="Email" error={errors.email}>{(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      <Field label="Password" error={errors.password}>{(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <ErrorBanner error={err} /><Button type="submit" loading={busy} className="w-full">Sign in</Button></form></Card>
    {process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS !== 'false' && <Card title="Demo accounts (synthetic)"><p className="mb-2 text-xs text-slate-500">Password for all demo users: <code>Demo#Pass2026</code></p>
      <ul className="grid grid-cols-2 gap-2 text-xs">{DEMO.map(([r, e]) => <li key={e}><button type="button" className="w-full rounded border border-slate-200 px-2 py-1 text-left hover:bg-brand-50" onClick={() => { setEmail(e); setPassword('Demo#Pass2026'); }}><strong>{r}</strong><br />{e}</button></li>)}</ul></Card>}</main>;
}
