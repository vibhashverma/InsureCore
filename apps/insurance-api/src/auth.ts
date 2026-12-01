import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Request } from 'express';
import { config } from './config';
import { query, tx } from './db';
import { AppError, unauthorized } from './errors';
import type { AuthUser, Role } from './http';

// ---- permission matrix (loaded from DB; role_permissions is the source of truth) ----
let perms: Map<string, Set<string>> | null = null;
export async function loadPermissions() {
  const { rows } = await query('SELECT role, permission FROM role_permissions');
  perms = new Map();
  for (const r of rows) {
    if (!perms.has(r.role)) perms.set(r.role, new Set());
    perms.get(r.role)!.add(r.permission);
  }
}
export function hasPermission(role: Role, perm: string) {
  if (!perms) throw new Error('permissions not loaded');
  return perms.get(role)?.has(perm) ?? false;
}
export function permissionMatrix() {
  return Object.fromEntries([...(perms ?? new Map())].map(([k, v]) => [k, [...v].sort()]));
}

// ---- passwords & tokens ----
export const hashPassword = (p: string) => bcrypt.hash(p, 10);
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function signAccess(u: { id: string; role: string }, sessionId: string) {
  return jwt.sign({ sub: u.id, role: u.role, sid: sessionId }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.accessTtlSec });
}

async function newSession(userId: string, role: string) {
  const refresh = crypto.randomBytes(32).toString('base64url');
  const { rows } = await query(
    `INSERT INTO user_sessions(user_id, refresh_hash, expires_at) VALUES ($1,$2, now() + make_interval(secs => $3)) RETURNING id`,
    [userId, sha256(refresh), config.refreshTtlSec],
  );
  return { accessToken: signAccess({ id: userId, role }, rows[0].id), refreshToken: refresh, expiresIn: config.accessTtlSec };
}

const MAX_FAILS = 5;
export async function login(email: string, password: string) {
  const { rows } = await query('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
  const u = rows[0];
  const generic = new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  if (!u || !u.active) { await bcrypt.compare(password, '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali'); throw generic; }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked. Try again later.');
  if (!(await bcrypt.compare(password, u.password_hash))) {
    await query(`UPDATE users SET failed_logins = failed_logins + 1,
      locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + interval '15 minutes' ELSE locked_until END WHERE id=$1`, [u.id, MAX_FAILS]);
    throw generic;
  }
  await query('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
  return { ...(await newSession(u.id, u.role)), user: publicUser(u) };
}

export function publicUser(u: any) {
  return { id: u.id, email: u.email, fullName: u.full_name, role: u.role, agentId: u.agent_id, region: u.region };
}

/** Refresh-token rotation with reuse detection: replaying a rotated token revokes every session of that user. */
export async function refresh(token: string) {
  const h = sha256(token);
  const out = await tx(async (c) => {
    const { rows } = await c.query('SELECT * FROM user_sessions WHERE refresh_hash=$1 FOR UPDATE', [h]);
    const s = rows[0];
    if (!s) throw new AppError(401, 'INVALID_REFRESH', 'Invalid refresh token');
    if (s.revoked_at) return { reuseOf: s.user_id as string }; // must NOT throw here: the revocation below has to COMMIT
    if (new Date(s.expires_at) < new Date()) throw new AppError(401, 'INVALID_REFRESH', 'Refresh token expired');
    const u = (await c.query('SELECT * FROM users WHERE id=$1', [s.user_id])).rows[0];
    if (!u?.active) throw new AppError(401, 'INVALID_REFRESH', 'Account disabled');
    await c.query('UPDATE user_sessions SET revoked_at=now() WHERE id=$1', [s.id]);
    const next = crypto.randomBytes(32).toString('base64url');
    const ns = await c.query(`INSERT INTO user_sessions(user_id, refresh_hash, expires_at) VALUES ($1,$2, now() + make_interval(secs => $3)) RETURNING id`,
      [u.id, sha256(next), config.refreshTtlSec]);
    return { accessToken: signAccess(u, ns.rows[0].id), refreshToken: next, expiresIn: config.accessTtlSec };
  });
  if ('reuseOf' in out) {
    await revokeAllSessions((out as { reuseOf: string }).reuseOf);
    throw new AppError(401, 'REFRESH_REUSE_DETECTED', 'Session revoked');
  }
  return out;
}

export async function logout(sessionId: string) {
  await query('UPDATE user_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [sessionId]);
}
export async function revokeAllSessions(userId: string) {
  await query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
}

/** Verifies the bearer token AND that its session is still live (immediate revocation). */
export async function authenticate(req: Request) {
  const h = req.header('authorization') ?? '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) throw unauthorized();
  let p: any;
  try { p = jwt.verify(m[1], config.jwtSecret, { algorithms: ['HS256'] }); } catch { throw unauthorized('Invalid or expired token'); }
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.role, u.agent_id, u.active, s.revoked_at, s.expires_at
       FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id=$1 AND u.id=$2`, [p.sid, p.sub]);
  const r = rows[0];
  if (!r || !r.active || r.revoked_at || new Date(r.expires_at) < new Date()) throw unauthorized('Session is no longer valid');
  const user: AuthUser = { id: r.id, role: r.role, email: r.email, fullName: r.full_name, agentId: r.agent_id, sessionId: p.sid };
  req.ctx.user = user;
  return user;
}
