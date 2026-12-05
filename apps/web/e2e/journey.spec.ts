import { expect, test } from '@playwright/test';
import { login, logout, pdf, shot } from './helpers';

/** One continuous business journey across five roles, through the real UI, API, Python engine and database. */
test.describe.serial('InsureCore end-to-end journey', () => {
  let claimUrl = ''; let claimNumber = ''; let settlementUrl = '';

  test('public: catalog, comparison and anonymous estimate', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
    await expect(page.getByText('Auto Shield').first()).toBeVisible();
    await shot(page, 'assessment-01-frontend', 'product-catalog');
    await page.getByLabel('Compare Auto Shield').check();
    await page.getByLabel('Compare Home Plus').check();
    await expect(page.getByRole('table', { name: 'Product comparison' })).toBeVisible();
    await shot(page, 'assessment-01-frontend', 'coverage-comparison');

    await page.getByRole('link', { name: 'Get an estimate' }).first().click();
    await page.getByLabel('Insurance product').selectOption({ label: 'Auto Shield' });
    await page.getByLabel('Full name').fill('Visitor Example');
    await page.getByLabel('Date of birth').fill('1990-06-15');
    await page.getByLabel(/^Limit/).first().fill('20000.00');
    await page.getByRole('button', { name: 'Calculate estimate' }).click();
    await expect(page.getByText(/for the 12-month term/)).toBeVisible();
    await expect(page.getByText(/Rating rules version 2026.1/)).toBeVisible();
    await shot(page, 'assessment-01-frontend', 'quote-calculator');
  });

  test('form validation is visible, accessible and keyboard friendly', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'valid email' })).toBeVisible();
    await page.getByLabel('Email').fill('holder@insurecore.test');
    await page.getByLabel('Password').fill('wrong-password');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Invalid email or password' })).toBeVisible();
    await shot(page, 'assessment-01-frontend', 'login-validation-error');
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/); // protected route redirects
  });

  test('policyholder: quote -> accept -> issue policy -> claim -> evidence -> submit', async ({ page }) => {
    await login(page, 'holder@insurecore.test');
    await shot(page, 'assessment-01-frontend', 'policyholder-dashboard');
    await page.goto('/quotes/new');
    await page.getByLabel('Insurance product').selectOption({ label: 'Auto Shield' });
    await page.getByLabel('Date of birth').fill('1985-03-10');
    await page.getByLabel(/^Limit/).first().fill('20000.00');
    await page.getByRole('button', { name: 'Create quote' }).click();
    await expect(page.getByRole('heading', { name: /^Quote Q-/ })).toBeVisible();
    await shot(page, 'assessment-02-backend', 'quote-generated');
    await page.getByRole('button', { name: 'Accept quote' }).click();
    await page.getByRole('button', { name: 'Issue policy' }).click();
    await expect(page.getByRole('heading', { name: /^Policy P-/ })).toBeVisible();
    await shot(page, 'assessment-02-backend', 'policy-issued');

    await page.getByRole('link', { name: 'File a claim' }).click();
    await expect(page.getByRole('heading', { name: 'Submit a claim' })).toBeVisible(); // the policy page also has a "Coverage" select
    await page.getByLabel('Coverage').selectOption({ index: 1 });
    await page.getByLabel('Cause of loss').selectOption({ label: 'Collision' });
    await page.getByLabel('Amount claimed').fill('3000.00');
    await page.getByLabel('Description').fill('Synthetic fender bender in a car park.');
    await page.getByRole('button', { name: 'Create claim' }).click();
    await expect(page.getByRole('heading', { name: /^Claim C-/ })).toBeVisible();
    claimUrl = page.url();
    claimNumber = (await page.getByRole('heading', { name: /^Claim C-/ }).innerText()).match(/C-\d+/)![0];
    await shot(page, 'assessment-01-frontend', 'claim-submission');

    for (const [kind, label] of [['police_report', 'Police Report'], ['photos', 'Photos'], ['repair_estimate', 'Repair Estimate']]) {
      await page.getByLabel('Evidence type').selectOption({ label });
      await page.getByLabel(/^File/).setInputFiles(pdf(kind));
      await page.getByRole('button', { name: 'Upload' }).click();
      await expect(page.getByRole('cell', { name: `${kind}.pdf` })).toBeVisible();
    }
    await shot(page, 'assessment-01-frontend', 'evidence-upload');
    await page.getByRole('button', { name: 'Submit claim' }).click();
    await expect(page.getByText('Pending Assignment').first()).toBeVisible();
    await expect(page.getByText(/Policy eligibility check/)).toBeVisible();
    await logout(page);
  });

  test('authorization: another policyholder cannot open this claim (server-side)', async ({ page }) => {
    await login(page, 'holder2@insurecore.test');
    await page.goto(claimUrl);
    await expect(page.getByText('Claim not found')).toBeVisible();
    await shot(page, 'assessment-04-security', 'cross-user-claim-denied');
    await logout(page);
  });

  test('claims officer: assign -> review -> assess -> approve', async ({ page }) => {
    await login(page, 'claims@insurecore.test');
    await page.goto('/claims');
    await shot(page, 'assessment-01-frontend', 'claims-dashboard');
    await page.goto(claimUrl);
    await page.getByLabel('Assign to').selectOption({ label: 'Chandra Claims (me)' });
    await page.getByRole('button', { name: 'Assign', exact: true }).click();
    await page.getByRole('button', { name: 'Start review' }).click();
    await page.getByLabel('Findings').fill('Evidence is consistent with the police report.');
    await shot(page, 'assessment-07-claims-workflow', 'assessment-form');
    await page.getByRole('button', { name: 'Save assessment' }).click();
    await expect(page.getByText('Covered amount:')).toBeVisible();
    await page.getByRole('button', { name: 'Approve claim' }).click();
    await page.getByLabel(/^Reason/).fill('Covered loss within the policy period.');
    await page.getByRole('button', { name: 'Approve claim' }).last().click();
    await expect(page.getByText('Settlement Pending').first()).toBeVisible();
    await shot(page, 'assessment-07-claims-workflow', 'claim-approved');
    await logout(page);
  });

  test('finance: approve settlement -> sandbox pay -> duplicate callback -> reconcile', async ({ page }) => {
    await login(page, 'finance@insurecore.test');
    await page.goto('/settlements');
    await page.getByRole('row', { name: new RegExp(claimNumber) }).getByRole('link', { name: 'Open' }).click();
    settlementUrl = page.url();
    await expect(page.getByText(/cannot be edited/)).toBeVisible();
    await page.getByRole('button', { name: 'Approve settlement' }).click();
    await page.getByRole('button', { name: /Pay \(sandbox\)/ }).click();
    await expect(page.getByText('Payout submitted to the sandbox provider.')).toBeVisible();
    await shot(page, 'assessment-08-integrations', 'payment-pending');
    await page.getByRole('button', { name: /twice \(duplicate\)/ }).click();
    await expect(page.getByRole('button', { name: /Reconcile/ })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Succeeded' })).toHaveCount(1); // exactly one successful attempt
    await shot(page, 'capstone', 'duplicate-callback-single-payment');
    await page.getByRole('button', { name: /Reconcile/ }).click();
    await expect(page.getByText('Reconciled', { exact: true }).first()).toBeVisible();
    await shot(page, 'assessment-08-integrations', 'settlement-reconciled');
    await logout(page);
  });

  test('policyholder sees the claim closed and a payment notification', async ({ page }) => {
    await login(page, 'holder@insurecore.test');
    await page.goto(claimUrl);
    await expect(page.getByRole('heading', { name: new RegExp(claimNumber) })).toContainText('Closed');
    await shot(page, 'assessment-07-claims-workflow', 'claim-closed-timeline');
    await page.goto('/notifications');
    await expect(page.getByText(`Payment sent for ${claimNumber}`).first()).toBeVisible();
    await logout(page);
  });
});

test.describe('role portals render real data', () => {
  for (const [role, email, heading, file] of [
    ['agent', 'agent@insurecore.test', /Welcome, Asha/, 'agent-portal'],
    ['underwriter', 'uw@insurecore.test', /Welcome, Uma/, 'underwriter-dashboard'],
    ['admin', 'admin@insurecore.test', /Welcome, Adam/, 'admin-dashboard'],
  ] as const) {
    test(`${role} dashboard`, async ({ page }) => {
      await login(page, email);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await shot(page, 'assessment-01-frontend', file);
    });
  }
  test('admin analytics page shows informational disclaimer', async ({ page }) => {
    await login(page, 'admin@insurecore.test');
    await page.goto('/admin/analytics');
    await expect(page.getByRole('note')).toContainText('NOT decisions');
    await shot(page, 'assessment-06-analytics', 'analytics-dashboard');
  });
  test('mobile viewport has a working menu', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const page = await ctx.newPage();
    await login(page, 'holder@insurecore.test');
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('navigation', { name: 'Mobile' }).getByRole('link', { name: 'My claims' })).toBeVisible();
    await shot(page, 'assessment-01-frontend', 'mobile-view');
    await ctx.close();
  });
});
