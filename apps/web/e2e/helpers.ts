import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

export const PASSWORD = process.env.E2E_PASSWORD || 'Demo#Pass2026';
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? path.resolve(__dirname, '../../../evidence');

/** Saves a REAL screenshot of the running app into the evidence folder (no mock-ups). */
export async function shot(page: Page, folder: string, name: string, fullPage = true) {
  const dir = path.join(EVIDENCE, folder);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage });
}

export async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
}
export const pdf = (text = 'synthetic') => ({ name: `${text}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% ${text} ${Math.random()}\n`) });
