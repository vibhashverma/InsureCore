import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

let py: ChildProcess | undefined;

async function waitFor(url: string, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${url}`);
}

/** Integration tests run against REAL PostgreSQL (insurecore_test) and the REAL FastAPI premium service. */
export async function setup() {
  const root = path.resolve(__dirname, '../../..');
  const bin = process.env.PYTHON_BIN ?? (fs.existsSync(path.join(root, '.venv/Scripts/python.exe')) ? path.join(root, '.venv/Scripts/python.exe') : fs.existsSync(path.join(root, '.venv/bin/python')) ? path.join(root, '.venv/bin/python') : 'python');
  py = spawn(bin, ['-m', 'uvicorn', 'app.main:app', '--port', '8011', '--log-level', 'warning'], { cwd: path.join(root, 'apps/premium-service'), stdio: 'ignore' });
  await waitFor('http://127.0.0.1:8011/health');

  const url = process.env.DATABASE_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore_test';
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); // fresh schema every run
  await admin.end();
}

export async function teardown() { py?.kill(); }
