import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_PASSWORD } from '../src/seed';
import { query } from '../src/db';
import { EMAILS, as, http, login, setup, userId } from './helpers';

beforeAll(setup);

describe('authentication', () => {
  it('logs in and returns tokens + user (success path)', async () => {
    const r = await http().post('/api/v1/auth/login').send({ email: EMAILS.holder, password: DEMO_PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body.data.accessToken).toBeTruthy();
    expect(r.body.data.user.role).toBe('policyholder');
    expect(r.body.data.user.password_hash).toBeUndefined();
    expect(r.headers['x-request-id']).toBeTruthy();
  });

  it('rejects bad credentials with a generic error (no user enumeration)', async () => {
    const a = await http().post('/api/v1/auth/login').send({ email: EMAILS.holder, password: 'wrong-password' });
    const b = await http().post('/api/v1/auth/login').send({ email: 'nobody@insurecore.test', password: 'wrong-password' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(a.body.error.requestId).toBeTruthy();
  });

  it('locks the account after repeated failures', async () => {
    for (let i = 0; i < 5; i++) await http().post('/api/v1/auth/login').send({ email: EMAILS.holder3, password: 'bad-bad-bad' });
    const r = await http().post('/api/v1/auth/login').send({ email: EMAILS.holder3, password: DEMO_PASSWORD });
    expect(r.status).toBe(423);
    await query(`UPDATE users SET failed_logins=0, locked_until=NULL WHERE email=$1`, [EMAILS.holder3]);
  });

  it('validates input and never leaks stack traces', async () => {
    const v = await http().post('/api/v1/auth/login').send({ email: 'not-an-email' });
    expect(v.status).toBe(400); expect(v.body.error.code).toBe('VALIDATION_ERROR');
    const bad = await http().post('/api/v1/auth/login').set('content-type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400); expect(JSON.stringify(bad.body)).not.toMatch(/at .*\.ts|node_modules|stack/i);
  });

  it('401 without / with garbage token', async () => {
    expect((await http().get('/api/v1/policies')).status).toBe(401);
    expect((await http().get('/api/v1/policies').set('Authorization', 'Bearer abc.def.ghi')).status).toBe(401);
  });

  it('refresh rotates; reusing a rotated token revokes ALL sessions (reuse detection)', async () => {
    const l = (await http().post('/api/v1/auth/login').send({ email: EMAILS.agent2, password: DEMO_PASSWORD })).body.data;
    const r1 = await http().post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await http().post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(reuse.status).toBe(401); expect(reuse.body.error.code).toBe('REFRESH_REUSE_DETECTED');
    const afterReuse = await http().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
    expect(afterReuse.status).toBe(401);
    const me = await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${r1.body.data.accessToken}`);
    expect(me.status).toBe(401); // access token's session was revoked too
  });

  it('logout revokes the session immediately', async () => {
    const l = (await http().post('/api/v1/auth/login').send({ email: EMAILS.holder2, password: DEMO_PASSWORD })).body.data;
    const h = { Authorization: `Bearer ${l.accessToken}` };
    expect((await http().get('/api/v1/auth/me').set(h)).status).toBe(200);
    expect((await http().post('/api/v1/auth/logout').set(h)).status).toBe(204);
    expect((await http().get('/api/v1/auth/me').set(h)).status).toBe(401);
  });

  it('deactivating a user revokes their sessions at once (admin)', async () => {
    const admin = await as(EMAILS.admin);
    const created = await http().post('/api/v1/admin/users').set(admin).send({ email: 'temp.user@insurecore.test', password: 'Temp#Pass12345', fullName: 'Temp User', role: 'policyholder' });
    expect(created.status).toBe(201);
    const t = (await http().post('/api/v1/auth/login').send({ email: 'temp.user@insurecore.test', password: 'Temp#Pass12345' })).body.data.accessToken;
    await http().patch(`/api/v1/admin/users/${created.body.data.id}`).set(admin).send({ active: false }).expect(200);
    expect((await http().get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`)).status).toBe(401);
  });

  it('admin cannot change own role', async () => {
    const admin = await as(EMAILS.admin);
    const r = await http().patch(`/api/v1/admin/users/${await userId(EMAILS.admin)}`).set(admin).send({ role: 'policyholder' });
    expect(r.status).toBe(403);
  });

  it('/health, /ready and /metrics are available', async () => {
    expect((await http().get('/health')).body.status).toBe('ok');
    expect((await http().get('/ready')).body.db).toBe('up');
    expect((await http().get('/metrics')).text).toContain('http_requests_total');
    await login(EMAILS.holder);
  });
});
