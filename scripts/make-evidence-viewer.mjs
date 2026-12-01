#!/usr/bin/env node
// Builds videos/final-demo/assets/evidence-viewer.html from REAL evidence files (used in the demo video to show test output).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f, max = 90) => { const p = path.join(root, 'evidence', f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter((l) => !/^\s*$/.test(l)).slice(0, max).join('\n') : `(missing ${f})`; };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sections = [
  ['capstone-tests', 'Capstone: duplicate approval / payment tests (real vitest output)', 'capstone/capstone-duplicate-payment-tests.txt', 40],
  ['security-tests', 'Security: access control & document authorization tests', 'assessment-04-security/security-tests.txt', 32],
  ['premium-tests', 'Premium & eligibility engine (pytest) with benchmark', 'assessment-05-premium-engine/premium-engine-test-results.txt', 45],
  ['before-fix', 'Incident reproduction BEFORE the fix (4 failing tests)', 'assessment-15-incidents/before-fix-reproduction.txt', 22],
  ['after-fix', 'Incident regression tests AFTER the fix', 'assessment-15-incidents/after-fix-regression-tests.txt', 25],
  ['inc1', 'INC-1 duplicate settlement simulation', 'assessment-15-incidents/INC-1-duplicate-settlement-simulation.txt', 20],
  ['backup', 'Encrypted backup & restore drill', 'assessment-14-deployment/backup-restore-drill.txt', 20],
  ['health', 'Final system status: health checks', 'assessment-09-docker/local-stack-health-checks.txt', 20],
];
const html = `<!doctype html><meta charset=utf-8><title>Evidence viewer</title><style>
body{margin:0;background:#0b1220;color:#d6e2ff;font:15px/1.45 Consolas,monospace}h2{position:sticky;top:0;margin:0;padding:12px 24px;background:#1e293b;color:#fff;font:600 20px system-ui}
pre{margin:0;padding:16px 24px 120px;white-space:pre-wrap}section{min-height:100vh;border-bottom:3px solid #334155}.ok{color:#86efac}.bad{color:#fca5a5}</style>
${sections.map(([id, title, f, n]) => `<section id="${id}"><h2>${esc(title)}</h2><pre>${esc(read(f, n)).replace(/(✓|PASS|OK )/g, '<span class=ok>$1</span>').replace(/(×|FAIL)/g, '<span class=bad>$1</span>')}</pre></section>`).join('\n')}`;
fs.mkdirSync(path.join(root, 'videos/final-demo/assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'videos/final-demo/assets/evidence-viewer.html'), html);
console.log('evidence viewer written');
