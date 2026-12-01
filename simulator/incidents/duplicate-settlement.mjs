// INC-1 SIMULATION (controlled failure): "what if the uniqueness safeguards were missing?"
// Runs against a THROWAWAY database (insurecore_incident). It deliberately DROPS the safeguards to reproduce the bug class,
// shows detection + repair, then proves the restored constraint prevents recurrence. This is a simulation, not a real incident.
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ADMIN = process.env.ADMIN_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/postgres';
const URL = process.env.INCIDENT_DB_URL ?? 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore_incident';
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/migrations');
const log = (...a) => console.log(...a);

const admin = new pg.Client({ connectionString: ADMIN }); await admin.connect();
await admin.query('DROP DATABASE IF EXISTS insurecore_incident'); await admin.query('CREATE DATABASE insurecore_incident'); await admin.end();

const db = new pg.Pool({ connectionString: URL, max: 10 });
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.query(fs.readFileSync(path.join(dir, f), 'utf8'));

// minimal fixture: holder, product, policy, claim in 'Settlement Pending'
const u = (await db.query(`INSERT INTO users(email,password_hash,full_name,role) VALUES ('h@x.test','x','H','policyholder') RETURNING id`)).rows[0].id;
const prod = (await db.query(`INSERT INTO products(code,name,category,description,base_premium) VALUES ('P1','P','auto','d',100) RETURNING id`)).rows[0].id;
const cov = (await db.query(`INSERT INTO coverages(product_id,code,name,description,min_limit,max_limit,rate) VALUES ($1,'C','C','d',1000,100000,0.01) RETURNING id`, [prod])).rows[0].id;
const q = (await db.query(`INSERT INTO quotes(product_id,customer_id,status,applicant,selections,term_start,term_end,premium,breakdown,rule_version,eligibility,expires_at)
  VALUES ($1,$2,'issued','{}','[]',current_date,current_date+365,100,'{}','2026.1','{}',now()+interval '1 day') RETURNING id`, [prod, u])).rows[0].id;
const pol = (await db.query(`INSERT INTO policies(quote_id,product_id,holder_id,status,effective_date,expiration_date,premium,rule_version) VALUES ($1,$2,$3,'active',current_date,current_date+365,100,'2026.1') RETURNING id`, [q, prod, u])).rows[0].id;
const mkClaim = async (n) => (await db.query(`INSERT INTO claims(policy_id,claimant_id,coverage_id,cause_code,loss_date,amount_claimed,description,status,decision,approved_amount)
  VALUES ($1,$2,$3,$4,current_date,500,'d','Settlement Pending','approved',450) RETURNING id`, [pol, u, cov, n])).rows[0].id;

// ---- Step 1: simulate the legacy defect: no UNIQUE(claim_id), no one-active-attempt index
await db.query('ALTER TABLE settlements DROP CONSTRAINT settlements_claim_id_key');
await db.query('DROP INDEX payment_one_active_idx');
log('STEP 1  safeguards removed (simulated legacy schema)');

// ---- Step 2: reproduce: two concurrent "approve" handlers with check-then-insert (the classic race)
const claim = await mkClaim('COLLISION');
const naiveOpenSettlement = async () => {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const ex = await c.query('SELECT 1 FROM settlements WHERE claim_id=$1', [claim]);   // check ...
    await new Promise((r) => setTimeout(r, 400));                                        // ... widen the race window
    if (!ex.rowCount) await c.query(`INSERT INTO settlements(claim_id, amount) VALUES ($1, 450)`, [claim]); // ... then act
    await c.query('COMMIT');
  } finally { c.release(); }
};
await Promise.all(Array.from({ length: 4 }, () => db.query('SELECT 1'))); // pre-warm connections so both handlers really overlap
await Promise.all([naiveOpenSettlement(), naiveOpenSettlement()]);
const dup = await db.query('SELECT id, amount, status FROM settlements WHERE claim_id=$1', [claim]);
log(`STEP 2  REPRODUCED: ${dup.rowCount} settlements exist for ONE claim ->`, dup.rows.map((r) => r.id.slice(0, 8)));

// ---- Step 3: detection query (this is what /admin/integrity + findDuplicatePayouts run in production)
const found = await db.query(`SELECT claim_id, count(*)::int AS settlements, sum(amount)::text AS total_exposure FROM settlements GROUP BY 1 HAVING count(*) > 1`);
log('STEP 3  DETECTED:', JSON.stringify(found.rows));

// ---- Step 4: repair: keep the earliest settlement, void duplicates ONLY if no payment attempts exist; otherwise escalate
await db.query('BEGIN');
const dupIds = (await db.query(`SELECT id FROM settlements WHERE claim_id=$1 ORDER BY created_at, id OFFSET 1`, [claim])).rows.map((r) => r.id);
const paid = (await db.query(`SELECT count(*)::int n FROM payment_attempts WHERE settlement_id = ANY($1)`, [dupIds])).rows[0].n;
if (paid) { log('STEP 4  ESCALATE: duplicate already has payment attempts -> manual recovery with finance'); }
else { await db.query('DELETE FROM settlements WHERE id = ANY($1)', [dupIds]); log(`STEP 4  REPAIRED: removed ${dupIds.length} unpaid duplicate(s)`); }
await db.query('COMMIT');

// ---- Step 5: restore safeguards and prove recurrence is impossible
await db.query('ALTER TABLE settlements ADD CONSTRAINT settlements_claim_id_key UNIQUE (claim_id)');
await db.query(`CREATE UNIQUE INDEX payment_one_active_idx ON payment_attempts(settlement_id) WHERE status IN ('initiated','pending','succeeded')`);
let blocked = false;
try { await db.query(`INSERT INTO settlements(claim_id, amount) VALUES ($1, 450)`, [claim]); } catch (e) { blocked = e.code === '23505'; }
const after = await db.query('SELECT count(*)::int n FROM settlements WHERE claim_id=$1', [claim]);
log(`STEP 5  PREVENTED: second insert rejected by database = ${blocked}; settlements for claim = ${after.rows[0].n}`);
const ok = dup.rowCount > 1 && found.rowCount === 1 && blocked && after.rows[0].n === 1; // must actually have reproduced
log(ok ? 'RESULT  PASS - incident reproduced, detected, repaired, and prevented' : 'RESULT  FAIL - scenario did not behave as expected');
await db.end();
process.exit(ok ? 0 : 1);
