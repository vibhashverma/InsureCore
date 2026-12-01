#!/usr/bin/env node
// Records a REAL walkthrough of the running application (Playwright video, captions overlay; no audio) and converts it to MP4.
// Prereqs: stack running (scripts/start-local.ps1), `node scripts/demo-prep.mjs`, `node scripts/make-evidence-viewer.mjs`.
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3100';
const OUT = path.join(root, 'videos/final-demo'); const RAW = path.join(OUT, 'raw');
fs.rmSync(RAW, { recursive: true, force: true }); fs.mkdirSync(RAW, { recursive: true });
const PW = 'Demo#Pass2026';
const SPEED = Number(process.env.DEMO_SPEED ?? 1);   // >1 shortens pauses (for rehearsal)

const browser = await chromium.launch({ slowMo: 140 });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, recordVideo: { dir: RAW, size: { width: 1366, height: 768 } } });
await ctx.addInitScript(() => {
  const draw = () => { try { const t = sessionStorage.getItem('__cap'); if (!t || document.getElementById('__cap')) return; const b = document.createElement('div'); b.id = '__cap'; b.textContent = t;
    Object.assign(b.style, { position: 'fixed', left: '0', right: '0', bottom: '0', zIndex: 99999, background: 'rgba(15,23,42,.93)', color: '#fff', font: '600 19px system-ui', padding: '13px 24px', textAlign: 'center', pointerEvents: 'none' }); document.body.appendChild(b); } catch {} };
  addEventListener('DOMContentLoaded', draw); setInterval(draw, 500);
});
const page = await ctx.newPage();
const wait = (ms) => page.waitForTimeout(ms / SPEED);
async function say(text, ms = 3500) {
  await page.evaluate((t) => { try { sessionStorage.setItem('__cap', t); } catch {} let b = document.getElementById('__cap');
    if (!b) { b = document.createElement('div'); b.id = '__cap'; Object.assign(b.style, { position: 'fixed', left: '0', right: '0', bottom: '0', zIndex: 99999, background: 'rgba(15,23,42,.93)', color: '#fff', font: '600 19px system-ui', padding: '13px 24px', textAlign: 'center', pointerEvents: 'none' }); document.body.appendChild(b); }
    b.textContent = t; }, text).catch(() => {});
  await wait(ms);
}
async function card(title, lines = [], ms = 4500, bg = 'linear-gradient(135deg,#312e81,#4f46e5)') {
  await page.setContent(`<body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;align-items:center;background:${bg};color:#fff;font-family:system-ui;text-align:center;padding:0 80px">
    <h1 style="font-size:52px;margin:0 0 20px">${title}</h1>${lines.map((l) => `<p style="font-size:24px;margin:6px 0;opacity:.92">${l}</p>`).join('')}</body>`);
  await wait(ms);
}
const go = async (p) => { await page.goto(/^(https?|file):/.test(p) ? p : BASE + p); await page.waitForLoadState('networkidle').catch(() => {}); };
async function login(email, who) {
  await go('/login'); await say(`Signing in as ${who} (${email})`, 1800);
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL(/dashboard/); await page.waitForLoadState('networkidle').catch(() => {});
}
async function logout() { await page.getByRole('button', { name: 'Sign out' }).click(); await page.waitForURL(/login/); }
const scrollDown = async (px = 500, steps = 3) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, px); await wait(900); } };
const pdf = (n) => ({ name: `${n}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% synthetic ${n} ${Math.random()}\n`) });
const started = Date.now();
const t = () => `${Math.round((Date.now() - started) / 1000)}s`;
const log = (m) => console.log(`[${t()}] ${m}`);

// ============ 1. Intro & architecture ============
log('intro');
await card('InsureCore', ['Digital insurance policy, underwriting & claims platform', 'Project 12 · Insurance / Policy & Claims', 'Synthetic data · sandbox integrations · real running application'], 5500);
await card('How it fits together', [
  '<b>Next.js</b> UI → <b>Express API</b> (business rules, authorization, claims state machine)',
  '→ <b>PostgreSQL</b> (system of record) · <b>Postgres job queue</b> + worker',
  '→ <b>FastAPI premium & eligibility engine</b> (Decimal, versioned rules) · <b>FastAPI claims analytics</b> (informational)',
  '→ payment <b>sandbox</b> (signed webhooks) · object storage <b>mock</b> · identity <b>mock</b> · email/SMS <b>sandbox</b>',
  'A claim can never be approved or paid twice.'], 9000, 'linear-gradient(135deg,#0f172a,#1e3a8a)');

// ============ 2. Public site ============
log('public site');
await go('/'); await say('Public landing page and product catalog — served from the real API', 3500);
await scrollDown(450, 1);
await page.getByLabel('Compare Auto Shield').check(); await page.getByLabel('Compare Home Plus').check();
await say('Coverage comparison between products: limits, ages, underwriting, exclusions', 3500); await scrollDown(500, 2);
await go('/products/' + (await (await fetch('http://localhost:4100/api/v1/products')).json()).data.find((p) => p.code === 'AUTO-STD').id);
await say('Coverage details: limit ranges, default deductibles and exclusions', 4000);
await go('/estimate'); await say('Eligibility questionnaire + instant estimate. The premium comes from the Python engine, not the browser', 3500);
await page.getByLabel('Insurance product').selectOption({ label: 'Auto Shield' });
await page.getByLabel('Full name').fill('Visitor Example'); await page.getByLabel('Date of birth').fill('2015-05-05');
await page.getByLabel(/^Limit/).first().fill('20000.00'); await page.getByRole('button', { name: 'Calculate estimate' }).click();
await say('A 10-year-old is ineligible: the engine returns the reason (AGE_OUT_OF_RANGE)', 4500);
await page.getByLabel('Date of birth').fill('1990-06-15'); await page.getByRole('button', { name: 'Calculate estimate' }).click();
await page.getByText(/for the 12-month term/).waitFor(); await say('Eligible applicant: exact Decimal premium, rule version 2026.1 recorded', 5000);

// ============ 3. Policyholder: quote -> policy ============
log('policyholder quote');
await login('holder@insurecore.test', 'a policyholder'); await say('Policyholder dashboard', 3000);
await go('/quotes/new'); await say('Create a quote: product, applicant, coverage limit and deductible', 3000);
await page.getByLabel('Insurance product').selectOption({ label: 'Auto Shield' });
await page.getByLabel('Date of birth').fill('1985-03-10'); await page.getByLabel(/^Limit/).first().fill('20000.00');
await page.getByRole('button', { name: 'Create quote' }).click();
await page.getByRole('heading', { name: /^Quote Q-/ }).waitFor(); await say('Quote generated: premium breakdown, factors and the pinned rule version', 5000); await scrollDown(450, 2);
await page.getByRole('button', { name: 'Accept quote' }).click(); await wait(1500);
await page.getByRole('button', { name: 'Issue policy' }).click();
await page.getByRole('heading', { name: /^Policy P-/ }).waitFor(); await say('Policy issued (idempotent: issuing twice returns the same policy)', 4500); await scrollDown(450, 2);
const policyUrl = page.url();

// ---- endorsement
log('endorsement');
await page.evaluate(() => window.scrollTo(0, 0));
await say('Mid-term change: request a higher coverage limit (endorsement)', 3000);
await page.getByLabel('Coverage').selectOption({ index: 1 }); await page.getByLabel('New limit').fill('40000.00');
await page.getByRole('button', { name: 'Request change' }).click();
await page.getByText(/Request submitted/).waitFor(); await say('Premium change calculated under the policy’s PINNED rule version; awaiting underwriter', 4500);
await logout();

// ============ 4. Underwriter ============
log('underwriter');
await login('uw@insurecore.test', 'an underwriter'); await say('Underwriter dashboard: referred applications and pending endorsements', 4000);
await go('/endorsements'); await say('Endorsement queue: approve & apply (applied exactly once)', 3000);
await page.getByLabel('Reason').first().fill('Within appetite; limit increase approved.');
await page.getByRole('button', { name: 'Approve & apply' }).first().click(); await wait(2500);
await logout();

// ---- referral flow (Health product always underwritten)
await login('holder@insurecore.test', 'a policyholder'); await go('/quotes/new');
await say('Health product is always referred to an underwriter before it can be accepted', 3500);
await page.getByLabel('Insurance product').selectOption({ label: 'Health Basic' }); await page.getByLabel('Date of birth').fill('1980-02-02');
await page.getByRole('button', { name: 'Create quote' }).click(); await page.getByRole('heading', { name: /^Quote Q-/ }).waitFor();
await say('Status: Referred. The customer cannot accept until the underwriter decides', 4000); await logout();
await login('uw@insurecore.test', 'an underwriter'); await go('/quotes?status=referred'); await say('Application queue', 2500);
await page.getByRole('link', { name: 'Open' }).first().click(); await page.getByRole('heading', { name: /^Quote Q-/ }).waitFor();
await say('Underwriting review: eligibility, premium breakdown, referral reasons, rule version', 4500); await scrollDown(500, 2);
await page.getByLabel(/Reason/).fill('Acceptable risk profile for the requested cover.'); await page.getByRole('button', { name: 'Approve', exact: true }).click();
await say('Decision recorded with reason in the audit trail', 3500); await logout();

// ---- renewal
log('renewal');
await login('holder2@insurecore.test', 'another policyholder'); await go('/policies'); await say('A policy 30 days from expiry (prepared synthetic data, rule 2025.1)', 3500);
const renewNo = fs.readFileSync(path.join(root, '.run/demo-renewal-policy.txt'), 'utf8').trim();
await page.getByRole('row', { name: new RegExp(renewNo) }).getByRole('link', { name: 'Open' }).click(); await page.getByRole('heading', { name: /^Policy P-/ }).waitFor();
await page.getByRole('button', { name: 'Renew', exact: true }).click(); await page.getByText(/Renewed as a new policy/).waitFor();
await say('Renewal re-rates under the CURRENT rules (2026.1); the old policy keeps its own version', 5000); await go('/policies'); await say('New renewal policy listed', 3000); await logout();

// ============ 5. Claim submission ============
log('claim submission');
await login('holder@insurecore.test', 'a policyholder'); await go(policyUrl.replace(BASE, ''));
await page.getByRole('link', { name: 'File a claim' }).click(); await say('Submit a claim against the active policy', 3000);
await page.getByLabel('Coverage').selectOption({ index: 1 }); await page.getByLabel('Cause of loss').selectOption({ label: 'Collision' });
await page.getByLabel('Amount claimed').fill('3000.00'); await page.getByLabel('Description').fill('Synthetic fender bender in a car park.');
await page.getByRole('button', { name: 'Create claim' }).click(); await page.getByRole('heading', { name: /^Claim C-/ }).waitFor();
const claimUrl = page.url(); const claimNo = (await page.getByRole('heading', { name: /^Claim C-/ }).innerText()).match(/C-\d+/)[0];
await say(`Draft claim ${claimNo}: required evidence checklist for a collision`, 4000);
await page.getByLabel('Evidence type').selectOption({ label: 'Police Report' }); await page.getByLabel(/^File/).setInputFiles(pdf('police_report')); await page.getByRole('button', { name: 'Upload' }).click(); await wait(1500);
await say('Document upload: type allow-list, size limit, content check, private storage', 3500);
await page.getByRole('button', { name: 'Submit claim' }).click(); await page.getByText('Incomplete').first().waitFor();
await say('Completeness check: evidence missing → status Incomplete', 4000);
for (const [label, name] of [['Photos', 'photos'], ['Repair Estimate', 'repair_estimate']]) {
  await page.getByLabel('Evidence type').selectOption({ label }); await page.getByLabel(/^File/).setInputFiles(pdf(name)); await page.getByRole('button', { name: 'Upload' }).click(); await wait(1500);
}
await page.getByText('Pending Assignment').first().waitFor(); await say('All evidence received → automatically Pending Assignment', 4000); await scrollDown(600, 3);

// ---- duplicate claim
await go('/claims/new'); await say('Duplicate protection: the same policy, cause and loss date cannot be claimed twice', 3500);
await page.getByLabel('Policy').selectOption({ index: 1 }); await page.getByLabel('Coverage').selectOption({ index: 1 });
await page.getByLabel('Cause of loss').selectOption({ label: 'Collision' }); await page.getByLabel('Amount claimed').fill('3000.00'); await page.getByLabel('Description').fill('Same loss submitted again.');
await page.getByRole('button', { name: 'Create claim' }).click(); await page.getByText(/already exists/).waitFor(); await say('409 DUPLICATE_CLAIM — enforced by a database unique index, not the UI', 4500); await logout();

// ---- security: another customer
await login('holder3@insurecore.test', 'a different policyholder'); await go(claimUrl.replace(BASE, ''));
await page.getByText('Claim not found').waitFor(); await say('Security: another customer cannot open this claim — the server answers “not found”', 4500); await logout();

// ============ 6. Claims officer ============
log('claims officer');
await login('claims@insurecore.test', 'a claims officer'); await go('/claims'); await say('Claims queue', 3000);
await go(claimUrl.replace(BASE, ''));
await page.getByLabel('Assign to').selectOption({ label: 'Chandra Claims (me)' }); await page.getByRole('button', { name: 'Assign', exact: true }).click();
await say('Claim assignment', 2500); await page.getByRole('button', { name: 'Start review' }).click(); await say('Review: evidence checklist, documents, eligibility check by the engine', 4500);
await page.getByLabel('Findings').fill('Evidence is consistent with the police report.'); await say('Assessment: the covered amount is calculated by the engine, not typed in', 3500);
await page.getByRole('button', { name: 'Save assessment' }).click(); await page.getByText('Covered amount:').waitFor(); await scrollDown(400, 1);
await page.getByRole('button', { name: 'Approve claim' }).click(); await page.getByLabel(/^Reason/).fill('Covered loss within the policy period.');
await say('Approval: eligibility (dates, coverage, exclusions, limit) and evidence are re-checked in the same transaction', 4500);
await page.getByRole('button', { name: 'Approve claim' }).last().click(); await page.getByText('Settlement Pending').first().waitFor(); await say('Approved → exactly one settlement is opened (database-enforced)', 4500); await scrollDown(600, 3); await logout();

// ============ 7. Finance ============
log('finance');
await login('finance@insurecore.test', 'a finance officer'); await go('/settlements'); await say('Settlements', 2500);
await page.getByRole('row', { name: new RegExp(claimNo) }).getByRole('link', { name: 'Open' }).click();
await page.getByRole('button', { name: 'Approve settlement' }).click(); await say('Finance approves the settlement; the amount cannot be edited', 3500);
await page.getByRole('button', { name: /Pay \(sandbox\)/ }).click(); await page.getByText('Payout submitted to the sandbox provider.').waitFor();
await say('Payout submitted to the SANDBOX provider with an Idempotency-Key — no real money', 4500);
await page.getByRole('button', { name: /twice \(duplicate\)/ }).click(); await page.getByRole('button', { name: /Reconcile/ }).waitFor();
await say('The provider delivered the SAME signed webhook twice → still exactly one successful payment', 5500); await scrollDown(500, 2);
await page.getByRole('button', { name: /Reconcile/ }).click(); await page.getByText('Reconciled', { exact: true }).first().waitFor(); await say('Reconciled against provider state → claim Closed', 4000); await logout();

await login('holder@insurecore.test', 'the policyholder'); await go(claimUrl.replace(BASE, '')); await say(`${claimNo}: Closed, with the full timeline of actors, reasons and rule version`, 4000); await scrollDown(700, 3);
await go('/notifications'); await say('Email/SMS sandbox notifications for every step', 4000); await logout();

// ============ 8. Appeal flow ============
log('appeal');
await login('holder@insurecore.test', 'a policyholder');
// create 2nd policy + claim via UI quickly
await go('/quotes/new'); await page.getByLabel('Insurance product').selectOption({ label: 'Auto Shield' }); await page.getByLabel('Date of birth').fill('1985-03-10'); await page.getByLabel(/^Limit/).first().fill('15000.00');
await page.getByRole('button', { name: 'Create quote' }).click(); await page.getByRole('heading', { name: /^Quote Q-/ }).waitFor();
await page.getByRole('button', { name: 'Accept quote' }).click(); await wait(1200); await page.getByRole('button', { name: 'Issue policy' }).click(); await page.getByRole('heading', { name: /^Policy P-/ }).waitFor();
await page.getByRole('link', { name: 'File a claim' }).click(); await page.getByLabel('Coverage').selectOption({ index: 1 }); await page.getByLabel('Cause of loss').selectOption({ label: 'Collision' });
await page.getByLabel('Amount claimed').fill('2000.00'); await page.getByLabel('Description').fill('Second synthetic claim for the appeal demonstration.'); await page.getByRole('button', { name: 'Create claim' }).click();
await page.getByRole('heading', { name: /^Claim C-/ }).waitFor(); const c2 = page.url();
for (const [label, name] of [['Police Report', 'police_report'], ['Photos', 'photos'], ['Repair Estimate', 'repair_estimate']]) { await page.getByLabel('Evidence type').selectOption({ label }); await page.getByLabel(/^File/).setInputFiles(pdf(name + '2')); await page.getByRole('button', { name: 'Upload' }).click(); await wait(900); }
await page.getByRole('button', { name: 'Submit claim' }).click(); await page.getByText('Pending Assignment').first().waitFor(); await logout();
await login('claims@insurecore.test', 'a claims officer'); await go(c2.replace(BASE, ''));
await page.getByLabel('Assign to').selectOption({ label: 'Chandra Claims (me)' }); await page.getByRole('button', { name: 'Assign', exact: true }).click(); await wait(1200); await page.getByRole('button', { name: 'Start review' }).click(); await wait(1200);
await page.getByLabel('Findings').fill('Photos appear inconsistent with the report.'); await page.getByLabel('Recommendation').selectOption('reject'); await page.getByRole('button', { name: 'Save assessment' }).click(); await page.getByText('Covered amount:').waitFor();
await page.getByRole('button', { name: 'Reject claim' }).click(); await page.getByLabel(/^Reason/).fill('Evidence inconsistent.'); await page.getByRole('button', { name: 'Reject claim' }).last().click(); await page.getByText('Rejected').first().waitFor();
await say('Claim rejected with a recorded reason', 3500); await logout();
await login('holder@insurecore.test', 'the policyholder'); await go(c2.replace(BASE, '')); await say('The policyholder can appeal within 30 days', 3000);
await page.getByRole('button', { name: 'Appeal decision' }).click(); await page.getByLabel(/Why should/).fill('I have the original receipts proving the loss.'); await page.getByRole('button', { name: 'Appeal decision' }).last().click(); await page.getByText('Appeal Submitted').first().waitFor(); await logout();
await login('claims@insurecore.test', 'the ORIGINAL officer'); await go(c2.replace(BASE, '')); await page.getByRole('button', { name: 'Take appeal for review' }).click();
await page.getByText(/original decision-maker cannot review/i).waitFor(); await say('Separation of duties: the officer who rejected cannot review the appeal', 5000); await logout();
await login('claims2@insurecore.test', 'a different claims officer'); await go(c2.replace(BASE, '')); await page.getByRole('button', { name: 'Take appeal for review' }).click(); await wait(1500);
await page.getByRole('button', { name: 'Approve appeal' }).click(); await page.getByLabel(/^Reason/).fill('New evidence is convincing.'); await page.getByRole('button', { name: 'Approve appeal' }).last().click(); await page.getByText('Settlement Pending').first().waitFor();
await say('Appeal approved → one settlement opened', 4000); await logout();

// ============ 9. Agent ============
log('agent');
await login('agent@insurecore.test', 'an insurance agent'); await say('Agent portal dashboard', 3000); await go('/customers'); await say('Only the agent’s own customers are visible (record-level access)', 3500);
await go('/quotes/new'); await page.getByLabel('Insurance product').selectOption({ label: 'Travel Lite' }); await page.getByLabel('Customer').selectOption({ index: 1 });
await page.getByLabel('Full name').fill('Hari Holder'); await page.getByLabel('Date of birth').fill('1985-03-10'); await page.getByLabel(/^Limit/).first().fill('5000.00'); await say('Agent creates a quote on behalf of a customer', 3500);
await page.getByRole('button', { name: 'Create quote' }).click(); await page.getByRole('heading', { name: /^Quote Q-/ }).waitFor(); await say('Quote created and visible to the customer and the agent only', 3500); await logout();

// ============ 10. Admin ============
log('admin');
await login('admin@insurecore.test', 'an administrator'); await say('Administrator dashboard', 3000);
await go('/admin/users'); await say('Users and roles — the administrator manages access but cannot decide claims or read documents', 4500);
await go('/admin/products'); await say('Products and versioned rating rules (definitions are code-reviewed in Git, hash-locked)', 4500);
await go('/admin/audit'); await say('Append-only audit trail: actor, role, action, entity, request id', 4500); await scrollDown(400, 2);
await go('/admin/analytics'); await say('Claims analytics from the FastAPI service — informational indicators, never decisions', 4500); await scrollDown(550, 4);
await go('/admin/jobs'); await say('Background job health with dead-letter recovery', 4000); await logout();

// ============ 11. API docs + tests + incidents ============
log('api docs and evidence');
await go('http://localhost:4100/api/v1/openapi.json'); await say('OpenAPI 3.1 generated from the route registry — docs cannot drift from the code', 4500);
await go('http://localhost:8711/docs').catch(() => {}); await wait(3500); await say('FastAPI Swagger UI for the premium & eligibility engine', 4000);
await go('http://localhost:8711/v1/rules/2026.1'); await say('Explicit rule versions: 2025.1 and 2026.1 coexist; issued policies keep theirs', 4500);
const ev = 'file:///' + path.join(OUT, 'assets/evidence-viewer.html').replace(/\\/g, '/');
for (const [id, text, ms] of [
  ['capstone-tests', 'Automated capstone tests: concurrent approvals, duplicate payouts, retries, duplicate callbacks — real output', 7000],
  ['security-tests', 'Security tests: cross-user access, unauthorized documents, role boundaries, settlement manipulation', 6000],
  ['premium-tests', 'Premium engine tests and benchmark', 5500],
  ['before-fix', 'Incident simulation: reproduce first (4 failing tests)', 6000],
  ['after-fix', 'Root cause fixed; regression tests pass', 5500],
  ['inc1', 'Duplicate settlement incident: reproduced, detected, repaired, prevented', 6000],
  ['backup', 'Encrypted backup and restore drill', 5500]]) {
  await go(`${ev}#${id}`); await say(text, ms); await page.mouse.wheel(0, 300); await wait(1500);
}

// ============ 12. Final status ============
log('final status');
await go(ev + '#health'); await say('Final system status: every service healthy', 5000);
await card('Summary', ['Real running application · 5 roles end to end · exactly-once approval & payment', '88 API tests · 22+11 Python tests · 12 UI tests · 12 end-to-end tests', 'Mocked/sandboxed: payment provider, object storage, identity, email/SMS', 'Not done: cloud deployment, GitHub CI runs, Docker run'], 9000, 'linear-gradient(135deg,#064e3b,#047857)');
await card('Thank you', ['InsureCore — Project 12', 'Synthetic data only · educational project'], 4000);

await ctx.close(); await browser.close();
const vids = fs.readdirSync(RAW).filter((f) => f.endsWith('.webm'));
const webm = path.join(RAW, vids[0]);
const py = path.join(root, '.venv/Scripts/python.exe');
const ff = spawnSync(py, ['-c', 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
const mp4 = path.join(OUT, 'InsureCore_Project_Demo.mp4');
const r = spawnSync(ff, ['-y', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-preset', 'medium', '-movflags', '+faststart', mp4], { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr.slice(-1500)); process.exit(1); }
const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(ff, ['-i', mp4], { encoding: 'utf8' }).stderr);
console.log(`video: ${mp4}  duration ${dur ? `${+dur[1] * 60 + +dur[2]}m${Math.round(+dur[3])}s` : '?'}  size ${(fs.statSync(mp4).size / 1e6).toFixed(1)} MB  (recording took ${t()})`);
