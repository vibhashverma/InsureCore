// Background worker process (separate deployable). Shares domain code with the API via relative import.
// Job queue = PostgreSQL (SKIP LOCKED). Redis/BullMQ is the documented scale-out option (DECISIONS.md D-05).
import { loadPermissions } from '../../insurance-api/src/auth';
import { migrate, pool } from '../../insurance-api/src/db';
import { handlers, SCHEDULED } from '../../insurance-api/src/handlers';
import { enqueue, recoverStale, runOne } from '../../insurance-api/src/jobs';
import { log } from '../../insurance-api/src/logger';

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await migrate();
  await loadPermissions();
  log.info('worker started', { handlers: Object.keys(handlers) });
  const recovered = await recoverStale(5);
  if (recovered) log.warn('recovered stale running jobs after restart', { recovered });

  const tick = setInterval(async () => {
    const minute = new Date().toISOString().slice(0, 16);
    for (const t of SCHEDULED) await enqueue(null, t, {}, `${t}-${minute}`).catch((e) => log.error('schedule failed', { err: e.message }));
  }, 60_000);

  const stop = (sig: string) => { log.info('worker stopping', { sig }); stopping = true; clearInterval(tick); };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));

  while (!stopping) {
    const did = await runOne(handlers).catch((e) => { log.error('worker loop error', { err: e.message }); return false; });
    if (!did) await sleep(1000);
  }
  await pool.end();
  log.info('worker stopped cleanly');
}
main().catch((e) => { log.error('fatal', { err: e.message }); process.exit(1); });
