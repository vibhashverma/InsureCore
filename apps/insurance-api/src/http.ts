import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { z, type ZodType } from 'zod';
import { AppError, forbidden, unauthorized } from './errors';
import { log } from './logger';
import { authenticate, hasPermission } from './auth';

export type Role = 'policyholder' | 'agent' | 'underwriter' | 'claims_officer' | 'finance_officer' | 'administrator';
export interface AuthUser { id: string; role: Role; email: string; fullName: string; agentId: string | null; sessionId: string }
export interface Ctx { requestId: string; user?: AuthUser }
declare module 'express-serve-static-core' {
  interface Request { ctx: Ctx }
}

export interface RouteSpec {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  summary: string;
  tag: string;
  auth?: 'none' | 'user' | 'internal';
  perm?: string;
  body?: ZodType;
  query?: ZodType;
  idempotencyKey?: 'required' | 'optional';
  description?: string;
}
export const registry: (RouteSpec & { fullPath: string })[] = [];
export const API_PREFIX = '/api/v1';

export function requestContext(): RequestHandler {
  return (req, res, next) => {
    const id = (req.header('x-request-id') ?? '').slice(0, 64).replace(/[^\w.-]/g, '') || crypto.randomUUID();
    req.ctx = { requestId: id };
    res.setHeader('x-request-id', id);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      metrics.observe(req.method, (req.route?.path as string) ?? 'unmatched', res.statusCode, ms);
      log.info('request', { requestId: id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms), userId: req.ctx.user?.id });
    });
    next();
  };
}

export const metrics = {
  counts: new Map<string, number>(),
  durMs: new Map<string, number>(),
  observe(method: string, route: string, status: number, ms: number) {
    const k = `${method} ${route} ${status}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
    this.durMs.set(k, (this.durMs.get(k) ?? 0) + ms);
  },
  render() {
    let out = '# TYPE http_requests_total counter\n';
    for (const [k, v] of this.counts) {
      const [m, r, s] = k.split(' ');
      out += `http_requests_total{method="${m}",route="${r}",status="${s}"} ${v}\n`;
    }
    out += '# TYPE http_request_duration_ms_sum counter\n';
    for (const [k, v] of this.durMs) {
      const [m, r, s] = k.split(' ');
      out += `http_request_duration_ms_sum{method="${m}",route="${r}",status="${s}"} ${v.toFixed(1)}\n`;
    }
    return out;
  },
};

export function validate(schema: ZodType, data: unknown) {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data as any;
}

export interface Handled extends Request { parsedBody: any; parsedQuery: any }

/** Register an endpoint: auth, permission, validation and OpenAPI metadata in one place. */
export function route(router: Router, spec: RouteSpec, handler: (req: Handled, res: Response) => Promise<unknown> | unknown) {
  registry.push({ ...spec, fullPath: API_PREFIX + spec.path });
  const wrapped: RequestHandler = async (req, res, next) => {
    try {
      const mode = spec.auth ?? 'user';
      if (mode === 'user') {
        await authenticate(req);
        if (spec.perm && !hasPermission(req.ctx.user!.role, spec.perm)) throw forbidden();
      } else if (mode === 'internal') {
        const tok = req.header('x-internal-token') ?? '';
        const { config } = await import('./config');
        const a = Buffer.from(tok), b = Buffer.from(config.internalToken);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw unauthorized('Invalid service token');
      }
      const h = req as Handled;
      if (spec.body) h.parsedBody = validate(spec.body, req.body);
      if (spec.query) h.parsedQuery = validate(spec.query, req.query);
      if (spec.idempotencyKey === 'required' && !req.header('idempotency-key')) {
        throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
      }
      const result = await handler(h, res);
      if (!res.headersSent && result !== undefined) res.json({ data: result });
    } catch (e) {
      next(e);
    }
  };
  (router as any)[spec.method](spec.path, wrapped);
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  const requestId = req.ctx?.requestId;
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large', requestId } });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON body', requestId } });
  log.error('unhandled error', { requestId, err: err?.message, stack: err?.stack, code: err?.code });
  // never leak internals / stack traces
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId } });
}

export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export function paged<T>(rows: T[], total: number, q: { limit: number; offset: number }) {
  return { data: rows, page: { limit: q.limit, offset: q.offset, total } };
}

// --- tiny fixed-window rate limiter (per process). Redis-backed in multi-instance deployments. ---
const hits = new Map<string, { n: number; reset: number }>();
export function rateLimit(name: string, max: number, windowMs: number): RequestHandler {
  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test' && !process.env.RATE_LIMIT_TEST) return next();
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return next(); }
    if (++h.n > max) {
      res.setHeader('retry-after', Math.ceil((h.reset - now) / 1000));
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', requestId: req.ctx?.requestId } });
    }
    next();
  };
}
