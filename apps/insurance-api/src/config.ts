const env = process.env;
const isProd = env.NODE_ENV === 'production';

function secret(name: string, dev: string): string {
  const v = env[name];
  if (v) return v;
  if (isProd) throw new Error(`${name} must be set in production`);
  return dev;
}

export const config = {
  env: env.NODE_ENV ?? 'development',
  isProd,
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore',
  jwtSecret: secret('JWT_SECRET', 'dev-only-jwt-secret-change-me-please-123456'),
  webhookSecret: secret('WEBHOOK_SECRET', 'dev-only-webhook-secret'),
  internalToken: secret('INTERNAL_SERVICE_TOKEN', 'dev-only-internal-token'),
  accessTtlSec: Number(env.ACCESS_TTL_SEC ?? 900),
  refreshTtlSec: Number(env.REFRESH_TTL_SEC ?? 60 * 60 * 24 * 7),
  premiumUrl: env.PREMIUM_SERVICE_URL ?? 'http://localhost:8001',
  analyticsUrl: env.ANALYTICS_SERVICE_URL ?? 'http://localhost:8002',
  storageDir: env.STORAGE_DIR ?? './storage',
  maxUploadBytes: Number(env.MAX_UPLOAD_BYTES ?? 2 * 1024 * 1024),
  corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:3000',
  logLevel: env.LOG_LEVEL ?? 'info',
  sandboxEnabled: env.SANDBOX_ENABLED ? env.SANDBOX_ENABLED === 'true' : !isProd,
  providerTimeoutMs: Number(env.PROVIDER_TIMEOUT_MS ?? 2500),
  claimAppealDays: 30,
  quoteTtlDays: 30,
};
