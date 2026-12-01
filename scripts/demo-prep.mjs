#!/usr/bin/env node
// Prepares SYNTHETIC demo data through the real API (+ one SQL date shift to make a policy renewal-ready). Idempotent enough to re-run.
// Disclosed in the demo: the renewal-ready policy's dates are shifted in the DB because a fresh policy is outside the 60-day renewal window.
import pg from 'pg';
const API = process.env.API ?? 'http://localhost:4100/api/v1';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore' }); await db.connect();
const call = async (path, o = {}, token) => {
  const r = await fetch(API + path, { method: o.method ?? 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const j = await r.json(); if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(j)}`); return j.data;
};
const login = async (email) => (await call('/auth/login', { method: 'POST', body: { email, password: 'Demo#Pass2026' } })).accessToken;
const prods = await call('/products');
const auto = prods.find((p) => p.code === 'AUTO-STD');
const today = (await db.query('SELECT current_date::text d')).rows[0].d;
const end = (await db.query(`SELECT (current_date+365)::text d`)).rows[0].d;
const t = await login('holder2@insurecore.test');
const q = await call('/quotes', { method: 'POST', body: { productId: auto.id, termStart: today, termEnd: end,
  applicant: { fullName: 'Hema Holder', dateOfBirth: '1988-07-21', region: 'COASTAL', priorClaims: 0 },
  selections: [{ coverageId: auto.coverages.find((c) => c.code === 'COLLISION').id, limit: '30000.00', deductible: '500.00' }] } }, t);
await call(`/quotes/${q.id}/accept`, { method: 'POST' }, t);
const pol = await call(`/quotes/${q.id}/issue`, { method: 'POST' }, t);
await db.query(`UPDATE policies SET effective_date=current_date-335, expiration_date=current_date+30, rule_version='2025.1' WHERE id=$1`, [pol.id]);
await db.query(`UPDATE quotes SET rule_version='2025.1' WHERE id=$1`, [q.id]);
import fs from 'node:fs';
fs.mkdirSync('.run', { recursive: true }); fs.writeFileSync('.run/demo-renewal-policy.txt', pol.number);
console.log(`renewal-ready synthetic policy ${pol.number} for holder2@insurecore.test (rule 2025.1, expires in 30 days)`);
await db.end();
