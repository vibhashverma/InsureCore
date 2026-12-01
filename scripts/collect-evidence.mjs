#!/usr/bin/env node
// Re-runs every test suite / check and stores the REAL output (with command, time, exit code) in evidence/. Nothing is hand-written.
//   node scripts/collect-evidence.mjs            (needs: embedded DB running on :5439; web/e2e needs the full stack from scripts/start-local.ps1)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const py = fs.existsSync(path.join(root, '.venv/Scripts/python.exe')) ? path.join(root, '.venv/Scripts/python.exe') : 'python';
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const only = process.argv.slice(2);
const results = [];

function run(file, cmd, args, cwd, opts = {}) {
  if (only.length && !only.some((o) => file.includes(o))) return;
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: path.join(root, cwd), encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...(opts.env ?? {}) } });
  const out = strip((r.stdout ?? '') + (r.stderr ?? ''));
  const dest = path.join(root, 'evidence', file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, `# command: (cd ${cwd}) ${cmd} ${args.join(' ')}\n# run at: ${new Date().toISOString()}   exit code: ${r.status}   duration: ${((Date.now() - t) / 1000).toFixed(1)}s\n\n${out}`);
  results.push({ file, exit: r.status });
  console.log(`${r.status === 0 ? 'PASS' : 'FAIL'}  ${file}`);
}
const vt = (file, tests, extra = []) => run(file, 'npx', ['vitest', 'run', '--reporter=verbose', ...tests, ...extra], 'apps/insurance-api');

// --- API / integration suites ---
vt('assessment-02-backend/api-tests-quotes-policies-claims.txt', ['test/quotes-policies.test.ts', 'test/claims.test.ts', 'test/auth.test.ts']);
vt('assessment-04-security/security-tests.txt', ['test/security.test.ts']);
vt('assessment-04-security/unauthorized-document-tests.txt', ['test/security.test.ts', 'test/incidents.test.ts'], ['-t', '"document|INC-4"']);
vt('assessment-07-claims-workflow/claims-workflow-tests.txt', ['test/claims.test.ts', 'test/capstone.test.ts']);
vt('assessment-08-integrations/integration-tests.txt', ['test/integrations.test.ts', 'test/capstone.test.ts'], ['-t', '"webhook|jobs|identity|callback|timeout|restart"']);
vt('assessment-12-testing/duplicate-claim-tests.txt', ['test/claims.test.ts'], ['-t', '"duplicate"']);
vt('assessment-12-testing/policy-expiry-and-coverage-boundary-tests.txt', ['test/claims.test.ts'], ['-t', '"expiry|boundary|effective|aggregate|exclusions|cancelled"']);
vt('assessment-12-testing/concurrent-approval-and-payout-idempotency-tests.txt', ['test/capstone.test.ts']);
vt('capstone/capstone-duplicate-payment-tests.txt', ['test/capstone.test.ts']);
vt('assessment-13-api-docs/api-contract-test.txt', ['test/integrations.test.ts'], ['-t', '"API contract"']);
vt('assessment-15-incidents/after-fix-regression-tests.txt', ['test/incidents.test.ts']);
run('assessment-12-testing/full-api-suite-with-coverage.txt', 'npx', ['vitest', 'run', '--coverage'], 'apps/insurance-api');
// --- Python ---
run('assessment-05-premium-engine/premium-engine-test-results.txt', py, ['-m', 'pytest', '-v', '-s'], 'apps/premium-service');
run('assessment-05-premium-engine/eligibility-boundary-tests.txt', py, ['-m', 'pytest', '-v', '-k', '"age or start or referral or expiry or min_premium or rules"'], 'apps/premium-service');
run('assessment-06-analytics/analytics-test-results.txt', py, ['-m', 'pytest', '-v', '-s'], 'apps/claims-analytics');
// --- Web ---
run('assessment-01-frontend/web-unit-tests.txt', 'npx', ['vitest', 'run', '--reporter=verbose'], 'apps/web');
run('assessment-01-frontend/web-typecheck.txt', 'npx', ['tsc', '--noEmit', '&&', 'echo', 'TYPECHECK_OK'], 'apps/web');
run('assessment-01-frontend/e2e-run.txt', 'npx', ['playwright', 'test'], 'apps/web');
// --- governance / ops ---
run('assessment-10-git/git-log.txt', 'git', ['log', '--stat', '--format="%h %an %ad %s"', '--date=short', '-n', '40'], '.');
run('assessment-10-git/rule-immutability-test.txt', py, ['-m', 'pytest', '-v', 'tests/test_rules_immutable.py'], 'apps/premium-service');
run('assessment-14-deployment/backup-restore-drill.txt', 'node', ['scripts/backup-restore.mjs', 'drill'], '.');
run('assessment-15-incidents/INC-1-duplicate-settlement-simulation.txt', 'node', ['simulator/incidents/duplicate-settlement.mjs'], '.');
run('assessment-09-docker/local-stack-health-checks.txt', 'node', ['scripts/health-check.mjs'], '.');

fs.writeFileSync(path.join(root, 'evidence/EVIDENCE_RUN_SUMMARY.md'), `# Evidence run summary\nGenerated ${new Date().toISOString()} by scripts/collect-evidence.mjs\n\n| Evidence file | Result |\n|---|---|\n${results.map((r) => `| ${r.file} | ${r.exit === 0 ? 'PASS' : 'FAIL (exit ' + r.exit + ')'} |`).join('\n')}\n`);
process.exit(results.some((r) => r.exit !== 0) ? 1 : 0);
