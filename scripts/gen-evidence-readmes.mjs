#!/usr/bin/env node
// Writes evidence/<folder>/README.md (checklist + inventory of the REAL files present). Statuses mirror PROJECT_STATUS.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ev = path.join(root, 'evidence');
const A = {
  'assessment-01-frontend': ['01 Insurance frontend', 'Verified', ['policyholder portal ✔', 'agent quote workflow ✔', 'underwriter dashboard ✔', 'claims review ✔', 'document upload ✔', 'administrator reporting ✔', 'responsive + keyboard + validation states ✔ (no formal WCAG audit)'], 'apps/web'],
  'assessment-02-backend': ['02 Insurance backend APIs', 'Verified', ['quotes, policy issue, renewal, endorsement ✔', 'claims, evidence, assessment, appeal, settlement ✔', 'validation, authz, pagination, errors, request ids, idempotency ✔'], 'apps/insurance-api'],
  'assessment-03-database': ['03 Insurance database', 'Verified', ['31 tables, 50 FKs, constraints, partial unique indexes ✔', 'immutable audit via triggers ✔', 'migrations (checksummed) ✔', 'indexes chosen by measurement (before/after plans) ✔'], 'database/'],
  'assessment-04-security': ['04 Insurance access security', 'Verified', ['RBAC + record-level access ✔', 'document permissions ✔', 'sensitive field handling ✔', 'traceable approvals ✔'], 'docs/security'],
  'assessment-05-premium-engine': ['05 Python premium & eligibility engine', 'Verified', ['Decimal, explicit precision ✔', 'rule versions + immutability lock ✔', 'boundary tests + benchmark ✔'], 'apps/premium-service'],
  'assessment-06-analytics': ['06 FastAPI claims analytics', 'Verified', ['volumes, processing times, anomalies, risk report ✔', 'informational only (no decisions) ✔', 'benchmark ✔'], 'apps/claims-analytics'],
  'assessment-07-claims-workflow': ['07 Claims workflow engine', 'Verified', ['submission → closure state machine ✔', 'idempotent transitions ✔', 'appeals with separation of duties ✔'], 'apps/insurance-api/src/claims'],
  'assessment-08-integrations': ['08 Insurance integrations', 'Mocked / sandbox (implemented + tested as such)', ['payment SANDBOX ✔ signature/retry/idempotency/duplicate events', 'object storage MOCK ✔', 'identity MOCK ✔', 'email/SMS SANDBOX ✔'], 'apps/insurance-api/src/integrations'],
  'assessment-09-docker': ['09 Docker insurance stack', 'Partial · Docker files NOT verified (Docker not installed). Non-Docker stack verified.', ['Dockerfiles + Compose written ✔', 'docker compose up ✘ NOT RUN', 'local (non-Docker) stack health checks ✔'], 'docker/'],
  'assessment-10-git': ['10 Git change governance', 'Partial', ['commit history ✔', 'rule immutability test runs ✔', 'CODEOWNERS/templates/hooks written ✔', 'branch protection / reviews / tags on GitHub ✘ not active (no remote)'], 'docs/governance'],
  'assessment-11-cicd': ['11 Insurance CI/CD', 'Not verified', ['ci.yml + release.yml written, YAML syntax validated ✔', 'any GitHub Actions run ✘ none (no remote)', 'local equivalents of every CI test job run ✔ (see other evidence folders)'], '.github/workflows'],
  'assessment-12-testing': ['12 Claims and policy testing', 'Verified', ['policy expiry ✔', 'coverage boundaries ✔', 'duplicate claims ✔', 'concurrent approvals ✔', 'payout idempotency ✔', 'document authorization ✔', 'coverage report ✔'], 'apps/insurance-api/test'],
  'assessment-13-api-docs': ['13 Insurance API documentation', 'Verified (Postman generated, not executed)', ['OpenAPI generated from routes + contract test ✔', 'webhook contract documented ✔', 'Postman collection generated ✔ (not run in Postman/newman)'], 'docs/api'],
  'assessment-14-deployment': ['14 Insurance deployment', 'Not done (local backup/restore drill verified)', ['HTTPS / DNS / cloud ✘ NOT DONE', 'encrypted backup + restore drill ✔ (local)', 'monitoring/alerts ✘ not done'], 'docs/deployment'],
  'assessment-15-incidents': ['15 Insurance incident simulation', 'Verified', ['duplicate settlement ✔ (simulated)', 'incorrect premium ✔ (simulated)', 'missing evidence ✔ (real defect)', 'unauthorized document access ✔ (real defect)', 'failed claim workflow ✔ (real defect)', 'timezone date skew ✔ (real defect, extra)'], 'docs/incidents'],
  capstone: ['Capstone — no duplicate approval or payment', 'Verified', ['concurrent approvals ✔', 'duplicate payout / callback ✔', 'retry after timeout ✔', 'restart / lost webhook ✔', 'failed settlement ✔', 'expiry / coverage / exclusions ✔'], 'ARCHITECTURE.md §5'],
};
const kb = (f) => `${(fs.statSync(f).size / 1024).toFixed(1)} KB`;
for (const [folder, [title, status, items, code]] of Object.entries(A)) {
  const d = path.join(ev, folder); fs.mkdirSync(d, { recursive: true });
  const files = fs.readdirSync(d).filter((f) => f !== 'README.md').sort();
  const md = `# Assessment ${title}\n\n**Status: ${status}**  \nCode/docs: \`${code}\`\n\n## Checklist\n${items.map((i) => `- ${i}`).join('\n')}\n\n## Evidence inventory (real files; none fabricated)\n${files.length ? files.map((f) => `- [${f}](${f}) — ${kb(path.join(d, f))}`).join('\n') : '- _(no automated evidence file for this item — see status above)_'}\n\nHow regenerated: \`node scripts/collect-evidence.mjs\` (test output) and \`cd apps/web && npx playwright test\` (screenshots). Full run summary: [../EVIDENCE_RUN_SUMMARY.md](../EVIDENCE_RUN_SUMMARY.md).\n`;
  fs.writeFileSync(path.join(d, 'README.md'), md);
}
console.log('evidence READMEs written for', Object.keys(A).length, 'folders');
