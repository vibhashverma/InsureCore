import { beforeAll, describe, expect, it } from 'vitest';
import { query } from '../src/db';
import { redact } from '../src/logger';
import { EMAILS, PDF_B64, approvedClaim, as, http, issuePolicy, key, setup, submittedClaim, upload, userId } from './helpers';

beforeAll(setup);

describe('document authorization (resource-level)', () => {
  it('owner, own agent and ASSIGNED officer can download; everyone else gets 404 and the denial is logged', async () => {
    const c = await submittedClaim(); const off = await as(EMAILS.claims);
    const docs = (await http().get(`/api/v1/documents?claimId=${c.claimId}`).set(c.h)).body.data;
    const url = `/api/v1/documents/${docs[0].id}/download`;
    const dl = await http().get(url).set(c.h);
    expect(dl.status).toBe(200); expect(dl.headers['content-type']).toMatch(/pdf/); expect(dl.headers['cache-control']).toMatch(/no-store/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff'); expect(dl.headers['content-disposition']).toMatch(/attachment/);
    expect((await http().get(url).set(await as(EMAILS.agent))).status).toBe(200);
    expect((await http().get(url).set(off)).status).toBe(404);  // officer not yet assigned
    await http().post(`/api/v1/claims/${c.claimId}/assign`).set(off).send({ officerId: await userId(EMAILS.claims) }).expect(200);
    expect((await http().get(url).set(off)).status).toBe(200);
    for (const who of [EMAILS.holder2, EMAILS.agent2, EMAILS.claims2]) expect((await http().get(url).set(await as(who))).status).toBe(404);
    for (const who of [EMAILS.finance, EMAILS.uw, EMAILS.admin]) expect([403, 404]).toContain((await http().get(url).set(await as(who))).status);
    expect((await http().get(url)).status).toBe(401);
    const denied = (await query('SELECT count(*)::int n FROM document_access_log WHERE document_id=$1 AND allowed=false', [docs[0].id])).rows[0].n;
    expect(denied).toBeGreaterThanOrEqual(3);
    expect((await http().get('/api/v1/documents/not-a-uuid/download').set(c.h)).status).toBe(404);
    expect((await http().get(`/api/v1/documents?claimId=${c.claimId}`).set(await as(EMAILS.holder2))).status).toBe(404);
  });

  it('document URLs are not guessable and storage keys are never exposed', async () => {
    const c = await submittedClaim();
    const docs = (await http().get(`/api/v1/documents?claimId=${c.claimId}`).set(c.h)).body.data;
    expect(JSON.stringify(docs)).not.toMatch(/storage_key|sha256/);
    expect(docs[0].id).toMatch(/^[0-9a-f-]{36}$/);
    const key = (await query('SELECT storage_key FROM documents WHERE id=$1', [docs[0].id])).rows[0].storage_key;
    expect(key).toMatch(/^[a-f0-9]{48}$/);
  });

  it('unsafe uploads are rejected: type, size, magic bytes, encoding; filename is sanitised; others cannot attach to my claim', async () => {
    const c = await submittedClaim(); const id = c.claimId;
    const draft = await http().post('/api/v1/claims').set(c.h).send({ policyId: c.policyId, coverageId: c.coverageId, causeCode: 'THEFT', lossDate: new Date().toISOString().slice(0, 10), amountClaimed: '100.00', description: 'Stolen radio' });
    const d = draft.body.data.id;
    expect((await upload(c.h, d, 'photos', PDF_B64, 'x.exe', 'application/x-msdownload')).body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect((await upload(c.h, d, 'photos', Buffer.from('MZ\x90\x00 not a pdf').toString('base64'), 'evil.pdf', 'application/pdf')).body.error.code).toBe('CONTENT_MISMATCH');
    expect((await upload(c.h, d, 'photos', '***not base64***', 'a.pdf', 'application/pdf')).body.error.code).toBe('INVALID_ENCODING');
    const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 * 1024 + 10, 65)]).toString('base64');
    expect((await upload(c.h, d, 'photos', big, 'big.pdf')).body.error.code).toBe('FILE_TOO_LARGE');
    expect((await upload(c.h, d, 'bad kind!', PDF_B64)).status).toBe(400);
    const ok = await upload(c.h, d, 'photos', Buffer.from('%PDF-1.7 traversal').toString('base64'), '../../etc/passwd.pdf');
    expect(ok.status).toBe(201); expect(ok.body.data.filename).not.toMatch(/[\\/]/);
    expect((await upload(await as(EMAILS.holder2), id, 'photos')).status).toBe(404);   // attach to someone else's claim
    expect((await upload(await as(EMAILS.finance), id, 'photos')).status).toBe(403);
  });

  it('documents cannot be added once a claim is decided (CLAIM_LOCKED)', async () => {
    const c = await approvedClaim();
    const r = await upload(c.h, c.claimId, 'photos', Buffer.from('%PDF-1.4 late').toString('base64'), 'late.pdf');
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('CLAIM_LOCKED');
  });

  it('re-uploading identical content is idempotent; new content for same kind creates version 2', async () => {
    const c = await submittedClaim();
    const draft = await http().post('/api/v1/claims').set(c.h).send({ policyId: c.policyId, coverageId: c.coverageId, causeCode: 'FIRE', lossDate: new Date().toISOString().slice(0, 10), amountClaimed: '100.00', description: 'Kitchen fire' });
    const d = draft.body.data.id;
    const a = await upload(c.h, d, 'fire_report', PDF_B64); const b = await upload(c.h, d, 'fire_report', PDF_B64);
    expect(a.status).toBe(201); expect(b.status).toBe(200); expect(b.body.data.id).toBe(a.body.data.id);
    const v2 = await upload(c.h, d, 'fire_report', Buffer.from('%PDF-1.4 revised').toString('base64'), 'rev.pdf');
    expect(v2.body.data.version).toBe(2);
  });
});

describe('role-based and record-level access', () => {
  it('cross-user policy and claim access returns 404 for other policyholders', async () => {
    const c = await submittedClaim(); const other = await as(EMAILS.holder3);
    expect((await http().get(`/api/v1/claims/${c.claimId}`).set(other)).status).toBe(404);
    expect((await http().get(`/api/v1/policies/${c.policyId}`).set(other)).status).toBe(404);
    const list = await http().get('/api/v1/claims?limit=100').set(other);
    expect(list.body.data.some((x: any) => x.id === c.claimId)).toBe(false);
    expect((await http().post('/api/v1/claims').set(other).send({ policyId: c.policyId, coverageId: c.coverageId, causeCode: 'FIRE', lossDate: new Date().toISOString().slice(0, 10), amountClaimed: '5.00', description: 'Not my policy' })).status).toBe(404);
  });

  it('agent can act only for assigned customers', async () => {
    const c = await submittedClaim();
    expect((await http().get(`/api/v1/claims/${c.claimId}`).set(await as(EMAILS.agent))).status).toBe(200);
    expect((await http().get(`/api/v1/claims/${c.claimId}`).set(await as(EMAILS.agent2))).status).toBe(404);
    const cust = await http().get('/api/v1/customers').set(await as(EMAILS.agent));
    expect(cust.body.data.every((u: any) => !u.password_hash)).toBe(true);
    expect((await http().get('/api/v1/customers').set(c.h)).status).toBe(403);
  });

  it('underwriter has no access to claims; claims officer none to quotes/underwriting; finance cannot assess or decide', async () => {
    const c = await submittedClaim();
    expect((await http().get('/api/v1/claims').set(await as(EMAILS.uw))).status).toBe(403);
    expect((await http().post(`/api/v1/quotes/${c.quoteId}/decision`).set(await as(EMAILS.claims)).send({ decision: 'approve', reason: 'nope nope' })).status).toBe(403);
    expect((await http().get('/api/v1/quotes').set(await as(EMAILS.claims))).status).toBe(403);
    const fin = await as(EMAILS.finance);
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(fin).send({ decision: 'approve', reason: 'finance approving' })).status).toBe(403);
    expect((await http().post(`/api/v1/claims/${c.claimId}/assessment`).set(fin).send({ summary: 'finance assessing', recommendation: 'approve' })).status).toBe(403);
    expect((await http().get(`/api/v1/claims/${c.claimId}`).set(fin)).status).toBe(404); // no settlement yet => not visible
  });

  it('sensitive fields: finance and admin never see claim narrative; admin cannot decide claims or read documents', async () => {
    const c = await approvedClaim();
    const fin = await http().get(`/api/v1/claims/${c.claimId}`).set(await as(EMAILS.finance));
    expect(fin.status).toBe(200); expect(fin.body.data.description).toBeUndefined(); expect(fin.body.data.documents).toEqual([]);
    const adm = await http().get(`/api/v1/claims/${c.claimId}`).set(await as(EMAILS.admin));
    expect(adm.body.data.description).toBeUndefined();
    expect((await http().post(`/api/v1/claims/${c.claimId}/decision`).set(await as(EMAILS.admin)).send({ decision: 'reject', reason: 'admin override' })).status).toBe(403);
    expect((await http().get(`/api/v1/documents?claimId=${c.claimId}`).set(await as(EMAILS.admin))).status).toBe(403);
    const own = await http().get(`/api/v1/claims/${c.claimId}`).set(c.h);
    expect(own.body.data.description).toMatch(/fender/);
  });

  it('settlement manipulation is blocked: policyholder/agent/officer cannot approve or pay; unapproved cannot be paid; key required', async () => {
    const c = await approvedClaim(); const url = `/api/v1/settlements/${c.settlementId}`;
    for (const who of [c.h, await as(EMAILS.agent), c.off, await as(EMAILS.uw), await as(EMAILS.admin)]) {
      expect((await http().post(`${url}/approve`).set(who)).status).toBe(403);
      expect((await http().post(`${url}/pay`).set(who).set('Idempotency-Key', key()).send()).status).toBe(403);
    }
    const fin = await as(EMAILS.finance);
    expect((await http().post(`${url}/pay`).set(fin).set('Idempotency-Key', key()).send()).body.error.code).toBe('INVALID_SETTLEMENT_STATE');
    expect((await http().post(`${url}/pay`).set(fin).send()).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await http().get(url).set(await as(EMAILS.holder2))).status).toBe(404);
    expect((await http().get(url).set(c.h)).status).toBe(200);
    // the amount can never be changed through the API surface
    expect((await http().patch(url).set(fin).send({ amount: '99999.00' })).status).toBe(404);
  });

  it('administrator privilege boundary: manages users/products/audit, but cannot touch claims decisions; non-admins cannot manage users', async () => {
    const admin = await as(EMAILS.admin);
    expect((await http().get('/api/v1/admin/users').set(admin)).status).toBe(200);
    expect((await http().get('/api/v1/admin/audit').set(admin)).status).toBe(200);
    for (const who of [EMAILS.holder, EMAILS.agent, EMAILS.uw, EMAILS.claims, EMAILS.finance]) {
      expect((await http().get('/api/v1/admin/users').set(await as(who))).status).toBe(403);
      expect((await http().get('/api/v1/admin/audit').set(await as(who))).status).toBe(403);
      expect((await http().post('/api/v1/admin/products').set(await as(who)).send({})).status).toBe(403);
    }
    expect((await http().get('/api/v1/admin/users').set(admin)).text).not.toMatch(/password_hash/);
  });

  it('audit trail is written for approvals with actor and request id', async () => {
    const c = await approvedClaim();
    const a = await query(`SELECT actor_role, request_id FROM audit_logs WHERE entity_id=$1 AND action='claim.approved'`, [c.claimId]);
    expect(a.rows[0].actor_role).toBe('claims_officer'); expect(a.rows[0].request_id).toBeTruthy();
    const ev = await query(`SELECT actor_id, request_id, rule_version FROM claim_events WHERE claim_id=$1 AND to_state='Approved'`, [c.claimId]);
    expect(ev.rows[0].actor_id).toBe(await userId(EMAILS.claims)); expect(ev.rows[0].rule_version).toBe('2026.1');
  });

  it('SQL-injection style input is treated as data', async () => {
    const h = await as(EMAILS.holder);
    const r = await http().get(`/api/v1/quotes?status=${encodeURIComponent("quoted' OR '1'='1")}`).set(h);
    expect(r.status).toBe(200); expect(r.body.data).toEqual([]);
    expect((await http().get(`/api/v1/customers?search=${encodeURIComponent("%'; DROP TABLE users;--")}`).set(await as(EMAILS.agent))).status).toBe(200);
    expect((await query('SELECT count(*)::int n FROM users')).rows[0].n).toBeGreaterThan(5);
  });

  it('logs redact secrets and personal data', () => {
    const out: any = redact({ password: 'x', nested: { authorization: 'Bearer abc', nationalId: 'SYN-1', dateOfBirth: '1990-01-01', ok: 'visible' }, contentBase64: 'AAAA' });
    expect(JSON.stringify(out)).not.toMatch(/Bearer abc|SYN-1|1990|AAAA/); expect(out.nested.ok).toBe('visible');
  });

  it('policy is required for claims: an agent cannot raise claims on a policy outside their book', async () => {
    const pol = await issuePolicy({ holder: EMAILS.holder3 }); // holder3 belongs to agent2
    const r = await http().post('/api/v1/claims').set(await as(EMAILS.agent)).send({ policyId: pol.policyId, coverageId: pol.coverageId, causeCode: 'FIRE', lossDate: new Date().toISOString().slice(0, 10), amountClaimed: '5.00', description: 'Out of scope' });
    expect(r.status).toBe(404);
  });
});
