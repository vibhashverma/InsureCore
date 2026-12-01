import express from 'express';
import { config } from './config';
import { pool } from './db';
import { errorHandler, metrics, registry, requestContext, API_PREFIX } from './http';
import { router as auth } from './routes/auth';
import { router as catalog } from './routes/catalog';
import { router as quotes } from './routes/quotes';
import { router as policies } from './routes/policies';
import { router as claims } from './routes/claims';
import { router as documents } from './routes/documents';
import { router as settlements } from './routes/settlements';
import { router as admin } from './routes/admin';
import { router as identity } from './routes/identity';
import { buildOpenApi } from './openapi';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestContext());
  app.use((req, res, next) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    const o = req.header('origin');
    if (o && o === config.corsOrigin) {
      res.setHeader('access-control-allow-origin', o);
      res.setHeader('access-control-allow-headers', 'authorization,content-type,idempotency-key,x-request-id');
      res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('access-control-expose-headers', 'x-request-id');
      res.setHeader('vary', 'origin');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  app.use(express.json({ limit: '3mb', verify: (req: any, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'insurance-api' })); // liveness
  app.get('/ready', async (_req, res) => {                                                 // readiness: dependencies
    try { await pool.query('SELECT 1'); res.json({ status: 'ready', db: 'up' }); }
    catch { res.status(503).json({ status: 'not_ready', db: 'down' }); }
  });
  app.get('/metrics', (_req, res) => res.type('text/plain').send(metrics.render()));

  for (const r of [auth, catalog, quotes, policies, claims, documents, settlements, admin, identity]) app.use(API_PREFIX, r);
  app.get(`${API_PREFIX}/openapi.json`, (_req, res) => res.json(buildOpenApi()));

  app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found', requestId: req.ctx.requestId } }));
  app.use(errorHandler);
  void registry;
  return app;
}
