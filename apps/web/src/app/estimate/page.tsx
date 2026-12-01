'use client';
import Link from 'next/link';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { QuoteForm } from '@/components/QuoteForm';

function Inner() {
  const sp = useSearchParams();
  return <QuoteForm mode="preview" productId={sp.get('product') ?? undefined} />;
}
export default function Estimate() {
  return <div className="mx-auto max-w-3xl space-y-4 p-6">
    <Link href="/" className="text-sm text-brand-700 underline">← Back to products</Link>
    <h1 className="text-2xl font-semibold">Quote estimate</h1>
    <p className="text-sm text-slate-600">Answer a few questions for an instant, non-binding estimate. Nothing is saved until you sign in and create a quote.</p>
    <Suspense><Inner /></Suspense></div>;
}
