import request from 'supertest';
import { createApp } from '../src/app';
import { loadPermissions } from '../src/auth';
import { migrate, query } from '../src/db';
import { seed, DEMO_PASSWORD } from '../src/seed';

export const app = createApp();
export const http = () => request(app);

let ready: Promise<void> | null = null;
export function setup() {
  ready ??= (async () => {
    await migrate(); await seed(); await loadPermissions();
    await query(`UPDATE users SET failed_logins=0, locked_until=NULL`);
  })();
  return ready;
}

const tokens = new Map<string, string>();
export async function login(email: string) {
  await setup();
  if (tokens.has(email)) return tokens.get(email)!;
  const r = await http().post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  tokens.set(email, r.body.data.accessToken);
  return r.body.data.accessToken as string;
}
export const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
export const as = async (email: string) => bearer(await login(email));

export const EMAILS = {
  holder: 'holder@insurecore.test', holder2: 'holder2@insurecore.test', holder3: 'holder3@insurecore.test',
  agent: 'agent@insurecore.test', agent2: 'agent2@insurecore.test', uw: 'uw@insurecore.test',
  claims: 'claims@insurecore.test', claims2: 'claims2@insurecore.test', finance: 'finance@insurecore.test', admin: 'admin@insurecore.test',
};

export async function today() { return (await query(`SELECT current_date::text d`)).rows[0].d as string; }
export async function addDays(ymd: string, n: number) { return (await query(`SELECT ($1::date + $2::int)::text d`, [ymd, n])).rows[0].d as string; }
export const userId = async (email: string) => (await query('SELECT id FROM users WHERE email=$1', [email])).rows[0].id as string;

export async function product(code: string) {
  const p = (await query('SELECT * FROM products WHERE code=$1', [code])).rows[0];
  const covs = (await query('SELECT * FROM coverages WHERE product_id=$1', [p.id])).rows;
  return { p, covs, cov: (c: string) => covs.find((x: any) => x.code === c) };
}

/** quote -> accept -> issue through the real API. */
export async function issuePolicy(opts: { holder?: string; limit?: string; deductible?: string; start?: string; dob?: string; region?: string } = {}) {
  const holder = opts.holder ?? EMAILS.holder;
  const { p, cov } = await product('AUTO-STD');
  const h = await as(holder);
  const start = opts.start ?? (await today());
  const q = await http().post('/api/v1/quotes').set(h).send({
    productId: p.id, termStart: start, termEnd: await addDays(start, 365),
    applicant: { fullName: 'Hari Holder', dateOfBirth: opts.dob ?? '1985-03-10', region: opts.region ?? 'NORTH', priorClaims: 0, nationalId: 'SYN-123456' },
    selections: [{ coverageId: cov('COLLISION').id, limit: opts.limit ?? '20000.00', deductible: opts.deductible ?? '500.00' }],
  });
  if (q.status !== 201) throw new Error('quote failed ' + JSON.stringify(q.body));
  await http().post(`/api/v1/quotes/${q.body.data.id}/accept`).set(h).expect(200);
  const i = await http().post(`/api/v1/quotes/${q.body.data.id}/issue`).set(h).expect(201);
  return { policyId: i.body.data.id as string, quoteId: q.body.data.id as string, coverageId: cov('COLLISION').id as string, holder, h };
}

export const PDF_B64 = Buffer.from('%PDF-1.4\n% synthetic test document\n').toString('base64');
export function upload(headers: any, claimId: string, kind: string, b64 = PDF_B64, filename = `${kind}.pdf`, contentType = 'application/pdf') {
  return http().post('/api/v1/documents').set(headers).send({ claimId, kind, filename, contentType, contentBase64: b64 });
}

let seq = 0;
export const uniqueLoss = async (daysAgo = 0) => addDays(await today(), -daysAgo);
export const key = (p = 'k') => `${p}-${Date.now()}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;

export const COLLISION_DOCS = ['police_report', 'photos', 'repair_estimate'];

/** Creates a claim on a fresh policy, uploads evidence, submits it. Ends in 'Pending Assignment'. */
export async function submittedClaim(opts: { amount?: string; cause?: string; lossDaysAgo?: number; holder?: string } = {}) {
  const pol = await issuePolicy({ holder: opts.holder });
  const c = await http().post('/api/v1/claims').set(pol.h).send({
    policyId: pol.policyId, coverageId: pol.coverageId, causeCode: opts.cause ?? 'COLLISION', lossDate: await uniqueLoss(opts.lossDaysAgo ?? 0),
    amountClaimed: opts.amount ?? '3000.00', description: 'Synthetic fender bender in car park',
  });
  if (c.status !== 201) throw new Error('claim create failed ' + JSON.stringify(c.body));
  const id = c.body.data.id as string;
  for (const k of COLLISION_DOCS) await upload(pol.h, id, k).expect(201);
  const s = await http().post(`/api/v1/claims/${id}/submit`).set(pol.h).expect(200);
  return { ...pol, claimId: id, status: s.body.data.status as string };
}

/** Drives a submitted claim to 'Settlement Pending' with a approval by claims@ . */
export async function approvedClaim(opts: Parameters<typeof submittedClaim>[0] = {}) {
  const c = await submittedClaim(opts);
  const off = await as(EMAILS.claims);
  await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
  await http().post(`/api/v1/claims/${c.claimId}/start-review`).set(off).expect(200);
  await http().post(`/api/v1/claims/${c.claimId}/assessment`).set(off).send({ summary: 'Evidence consistent with report.', recommendation: 'approve' }).expect(200);
  const d = await http().post(`/api/v1/claims/${c.claimId}/decision`).set(off).send({ decision: 'approve', reason: 'Covered loss within policy period' });
  if (d.status !== 201) throw new Error('approve failed ' + JSON.stringify(d.body));
  const s = (await query('SELECT * FROM settlements WHERE claim_id=$1', [c.claimId])).rows[0];
  return { ...c, off, settlementId: s.id as string, amount: s.amount as string };
}
