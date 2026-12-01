import { Router } from 'express';
import { z } from 'zod';
import * as auth from '../auth';
import { query } from '../db';
import { rateLimit, route } from '../http';
import { audit } from '../audit';

export const router = Router();
// per-IP throttle on credential endpoints (registered BEFORE the route)
router.use('/auth/login', rateLimit('login', 20, 60_000));

route(router, { method: 'post', path: '/auth/login', tag: 'Auth', summary: 'Log in with email and password', auth: 'none',
  body: z.object({ email: z.string().email(), password: z.string().min(1).max(200) }) },
  async (req, res) => {
    const out = await auth.login(req.parsedBody.email, req.parsedBody.password);
    await audit(null, { requestId: req.ctx.requestId, user: { ...out.user, fullName: out.user.fullName, sessionId: '', role: out.user.role as any, agentId: out.user.agentId } }, 'auth.login', 'user', out.user.id);
    res.json({ data: out });
  });
route(router, { method: 'post', path: '/auth/refresh', tag: 'Auth', summary: 'Rotate refresh token (reuse detection revokes all sessions)', auth: 'none',
  body: z.object({ refreshToken: z.string().min(10) }) },
  async (req) => auth.refresh(req.parsedBody.refreshToken));

route(router, { method: 'post', path: '/auth/logout', tag: 'Auth', summary: 'Revoke the current session' },
  async (req, res) => { await auth.logout(req.ctx.user!.sessionId); res.status(204).end(); });

route(router, { method: 'get', path: '/auth/me', tag: 'Auth', summary: 'Current user and effective permissions' },
  async (req) => {
    const u = req.ctx.user!;
    const matrix = auth.permissionMatrix();
    return { id: u.id, email: u.email, fullName: u.fullName, role: u.role, agentId: u.agentId, permissions: matrix[u.role] ?? [] };
  });

route(router, { method: 'get', path: '/notifications', tag: 'Auth', summary: 'My notifications (email/SMS sandbox + in-app)' },
  async (req) => {
    const { rows } = await query('SELECT id, channel, subject, body, status, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [req.ctx.user!.id]);
    return rows;
  });
