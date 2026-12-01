'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth, type Role } from '@/lib/auth';
import { titleCase } from '@/lib/format';
import { Button, Loading } from './ui';

const NAV: Record<Role, { href: string; label: string }[]> = {
  policyholder: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/quotes', label: 'My quotes' }, { href: '/policies', label: 'My policies' }, { href: '/claims', label: 'My claims' }, { href: '/notifications', label: 'Notifications' }],
  agent: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/customers', label: 'Customers' }, { href: '/quotes', label: 'Quotes' }, { href: '/policies', label: 'Policies' }, { href: '/claims', label: 'Claims' }],
  underwriter: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/quotes', label: 'Application queue' }, { href: '/endorsements', label: 'Endorsements' }, { href: '/policies', label: 'Policies' }],
  claims_officer: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/claims', label: 'Claims queue' }],
  finance_officer: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/settlements', label: 'Settlements' }],
  administrator: [{ href: '/dashboard', label: 'Dashboard' }, { href: '/admin/users', label: 'Users' }, { href: '/admin/products', label: 'Products & rules' }, { href: '/admin/audit', label: 'Audit trail' }, { href: '/admin/analytics', label: 'Analytics' }, { href: '/admin/jobs', label: 'Jobs & health' }],
};

export function Shell({ children }: { children: ReactNode }) {
  const { me, loading, logout } = useAuth();
  const router = useRouter(); const path = usePathname(); const [open, setOpen] = useState(false);
  useEffect(() => { if (!loading && !me) router.replace('/login'); }, [loading, me, router]);
  useEffect(() => setOpen(false), [path]);
  if (loading || !me) return <Loading />;
  const nav = NAV[me.role];
  const links = <ul className="space-y-1">{nav.map((n) => <li key={n.href}><Link href={n.href} aria-current={path === n.href || (n.href !== '/dashboard' && path.startsWith(n.href)) ? 'page' : undefined}
    className="block rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-brand-50 aria-[current=page]:bg-brand-100 aria-[current=page]:font-semibold aria-[current=page]:text-brand-700">{n.label}</Link></li>)}</ul>;
  return <div className="min-h-screen md:flex">
    <a href="#main" className="skip-link">Skip to content</a>
    <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white p-4 md:block" aria-label="Primary">
      <Link href="/" className="mb-6 block text-lg font-bold text-brand-700">InsureCore</Link>{links}</aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3"><button className="rounded-md border border-slate-300 px-2 py-1 text-sm md:hidden" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(!open)}>Menu</button>
          <span className="font-bold text-brand-700 md:hidden">InsureCore</span></div>
        <div className="flex items-center gap-3 text-sm"><span className="hidden text-right sm:block"><span className="block font-medium">{me.fullName}</span><span className="block text-xs text-slate-500">{titleCase(me.role)} · synthetic data</span></span>
          <Button variant="secondary" onClick={async () => { await logout(); router.push('/login'); }}>Sign out</Button></div></header>
      {open && <nav id="mobile-nav" aria-label="Mobile" className="border-b border-slate-200 bg-white p-3 md:hidden">{links}</nav>}
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-4 md:p-6">{children}</main>
      <footer className="border-t border-slate-200 bg-white px-4 py-2 text-center text-xs text-slate-500">Educational project · synthetic data only · sandbox integrations · not real insurance</footer></div></div>;
}
