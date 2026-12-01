import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Badge, Button, ErrorBanner, Field, Input, Pager } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { dateStr, money, moneyStr, titleCase, validate } from '@/lib/format';
import { claimSchema, loginSchema } from '@/lib/schemas';
import { quoteFormSchema } from '@/components/QuoteForm';

describe('formatting', () => {
  it('formats money from decimal strings without floating point', () => {
    expect(money('1234567.5')).toBe('$1,234,567.50');
    expect(money('0.1')).toBe('$0.10');
    expect(money(null)).toBe('—');
  });
  it('title-cases enum values', () => expect(titleCase('WATER_DAMAGE')).toBe('Water Damage'));
});

describe('schema validation (client-side; server re-validates)', () => {
  it('login: rejects bad email and empty password with messages', () => {
    const r = validate(loginSchema, { email: 'nope', password: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.errors.email).toMatch(/valid email/i); expect(r.errors.password).toBeTruthy(); }
  });
  it('money and dates', () => {
    expect(moneyStr.safeParse('1500.00').success).toBe(true);
    expect(moneyStr.safeParse('1,500').success).toBe(false);
    expect(moneyStr.safeParse('12.345').success).toBe(false);
    expect(dateStr.safeParse('2026-13-01x').success).toBe(false);
  });
  it('claim form requires uuid policy and a described loss', () => {
    const r = validate(claimSchema, { policyId: 'x', coverageId: '', causeCode: 'collision', lossDate: '2026-01-01', amountClaimed: '-1', description: 'hi' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toEqual(expect.arrayContaining(['policyId', 'coverageId', 'causeCode', 'amountClaimed', 'description']));
  });
  it('quote form: prior claims must be a whole non-negative number', () => {
    expect(quoteFormSchema.safeParse({ fullName: 'A B', dateOfBirth: '1990-01-01', region: 'NORTH', priorClaims: '2', termStart: '2026-12-01' }).success).toBe(true);
    expect(quoteFormSchema.safeParse({ fullName: 'A B', dateOfBirth: '1990-01-01', region: 'NORTH', priorClaims: '-1', termStart: '2026-12-01' }).success).toBe(false);
    expect(quoteFormSchema.safeParse({ fullName: 'A B', dateOfBirth: '1990-01-01', region: 'NORTH', priorClaims: '1.5', termStart: '2026-12-01' }).success).toBe(false);
  });
});

describe('accessible components', () => {
  it('Field wires label, aria-invalid and an alert message', () => {
    render(<Field label="Email" error="Enter a valid email">{(p) => <Input {...p} />}</Field>);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
  });
  it('Button shows a busy state and is not clickable while loading', async () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Save</Button>);
    const b = screen.getByRole('button', { name: /save/i });
    expect(b).toBeDisabled(); expect(b).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(b); expect(onClick).not.toHaveBeenCalled();
  });
  it('ErrorBanner shows API message, details and request id but never a stack', () => {
    render(<ErrorBanner error={new ApiError(422, 'INELIGIBLE', 'Applicant is not eligible', ['AGE_OUT_OF_RANGE: age 12'], 'req-123')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Applicant is not eligible');
    expect(screen.getByRole('alert')).toHaveTextContent('AGE_OUT_OF_RANGE');
    expect(screen.getByRole('alert')).toHaveTextContent('req-123');
    expect(screen.getByRole('alert')).not.toHaveTextContent(/at .*\.(ts|js)/);
  });
  it('Badge uses distinct tones for success / failure / pending', () => {
    const { rerender } = render(<Badge value="paid" />); expect(screen.getByText('Paid').className).toMatch(/emerald/);
    rerender(<Badge value="Payment Failed" />); expect(screen.getByText('Payment Failed').className).toMatch(/red/);
    rerender(<Badge value="Awaiting Evidence" />); expect(screen.getByText('Awaiting Evidence').className).toMatch(/amber/);
  });
  it('Pager is keyboard operable and hides when everything fits', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<Pager page={{ limit: 10, offset: 0, total: 5 }} onChange={onChange} />);
    expect(screen.queryByRole('navigation')).toBeNull();
    rerender(<Pager page={{ limit: 10, offset: 0, total: 25 }} onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await userEvent.tab(); await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(10);
  });
  it('controlled input works with keyboard typing', async () => {
    function C() { const [v, s] = useState(''); return <Field label="Name">{(p) => <Input {...p} value={v} onChange={(e) => s(e.target.value)} />}</Field>; }
    render(<C />); await userEvent.type(screen.getByLabelText('Name'), 'Hari'); expect(screen.getByLabelText('Name')).toHaveValue('Hari');
  });
});
