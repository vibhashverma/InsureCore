#!/usr/bin/env node
// Checks liveness/readiness of every InsureCore service of the running local stack. Exit 1 if any is unhealthy.
const targets = [
  ['web (login page)', 'http://localhost:3100/login'], ['api /health', 'http://localhost:4100/health'], ['api /ready (db)', 'http://localhost:4100/ready'],
  ['api via web proxy', 'http://localhost:3100/api/v1/products'], ['premium /ready', 'http://localhost:8711/ready'], ['analytics /ready', 'http://localhost:8712/ready'],
  ['api /metrics', 'http://localhost:4100/metrics'],
];
let bad = 0;
for (const [name, url] of targets) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.status} ${name.padEnd(22)} ${url}`); if (!r.ok) bad++; }
  catch (e) { console.log(`FAIL --- ${name.padEnd(22)} ${url}  (${e.message})`); bad++; }
}
console.log(`\n${new Date().toISOString()}  ${bad ? bad + ' unhealthy' : 'all healthy'}`);
process.exit(bad ? 1 : 0);
