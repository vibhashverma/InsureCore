import { createApp } from './app';
import { loadPermissions } from './auth';
import { config } from './config';
import { migrate, pool } from './db';
import { log } from './logger';

async function main() {
  if (process.env.AUTO_MIGRATE !== 'false') await migrate();
  await loadPermissions();
  const app = createApp();
  const server = app.listen(config.port, () => log.info('insurance-api listening', { port: config.port, env: config.env }));

  // Graceful shutdown: stop accepting, let in-flight requests finish, close the pool.
  let closing = false;
  const shutdown = (sig: string) => {
    if (closing) return; closing = true;
    log.info('shutting down', { sig });
    server.close(async () => { await pool.end().catch(() => {}); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
main().catch((e) => { log.error('fatal', { err: e.message }); process.exit(1); });
