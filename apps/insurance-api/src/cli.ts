import fs from 'node:fs';
import path from 'node:path';
import { migrate, pool } from './db';
import { createApp } from './app';
import { buildOpenApi } from './openapi';
import { seed } from './seed';
import { loadPermissions } from './auth';

const cmd = process.argv[2];
try {
  if (cmd === 'migrate') { console.log('applied:', await migrate()); }
  else if (cmd === 'seed') { await seed(); console.log('seeded'); }
  else if (cmd === 'openapi') {
    createApp();
    const out = path.resolve(process.cwd(), '../../docs/api/openapi.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(buildOpenApi(), null, 2));
    console.log('wrote', out);
  } else { console.log('usage: cli.ts migrate|seed|openapi'); process.exitCode = 1; }
  void loadPermissions;
} finally { await pool.end(); }
