'use client';
import { QuoteForm } from '@/components/QuoteForm';

export default function NewQuote() {
  return <div className="max-w-3xl space-y-4"><h1 className="text-2xl font-semibold">New quote</h1>
    <p className="text-sm text-slate-600">Premiums are calculated by the rating engine on the server using the current approved rule version.</p>
    <QuoteForm mode="create" /></div>;
}
