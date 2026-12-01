// Starts a private PostgreSQL (embedded binaries) on port 5439 for dev/test. Data in .pgdata (gitignored).
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
const dir = new URL('../.pgdata', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const fresh = !fs.existsSync(dir + '/PG_VERSION');
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'insurecore', password: 'insurecore_dev', port: 5439, persistent: true });
if (fresh) await pg.initialise();
await pg.start();
if (fresh) { await pg.createDatabase('insurecore'); await pg.createDatabase('insurecore_test'); }
console.log('postgres ready on 5439');
process.on('SIGINT', async () => { await pg.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
