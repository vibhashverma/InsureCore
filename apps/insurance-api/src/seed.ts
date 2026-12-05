import { hashPassword } from './auth';
import { pool, query } from './db';

/** Synthetic demo data only. Passwords are documented demo credentials (never real). Idempotent. */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Demo#Pass2026';

export async function seed() {
  // The documented default password is for local development only; a reachable deployment must supply its own.
  if (process.env.NODE_ENV === 'production' && !process.env.DEMO_PASSWORD) throw new Error('DEMO_PASSWORD must be set to seed a production environment');
  const hash = await hashPassword(DEMO_PASSWORD);
  const mk = async (email: string, name: string, role: string, region?: string, agentId?: string) => {
    const r = await query(`INSERT INTO users(email, password_hash, full_name, role, region, agent_id) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (email) DO UPDATE SET email=EXCLUDED.email RETURNING id`, [email, hash, name, role, region ?? null, agentId ?? null]);
    return r.rows[0].id as string;
  };
  const agent = await mk('agent@insurecore.test', 'Asha Agent', 'agent', 'NORTH');
  const agent2 = await mk('agent2@insurecore.test', 'Arun Agent', 'agent', 'SOUTH');
  await mk('uw@insurecore.test', 'Uma Underwriter', 'underwriter');
  await mk('claims@insurecore.test', 'Chandra Claims', 'claims_officer');
  await mk('claims2@insurecore.test', 'Chirag Claims', 'claims_officer');
  await mk('finance@insurecore.test', 'Farah Finance', 'finance_officer');
  await mk('admin@insurecore.test', 'Adam Admin', 'administrator');
  await mk('holder@insurecore.test', 'Hari Holder', 'policyholder', 'NORTH', agent);
  await mk('holder2@insurecore.test', 'Hema Holder', 'policyholder', 'COASTAL', agent);
  await mk('holder3@insurecore.test', 'Hugo Holder', 'policyholder', 'SOUTH', agent2);

  const prod = async (code: string, name: string, cat: string, desc: string, base: string, uw: boolean, minAge = 18, maxAge = 75) =>
    (await query(`INSERT INTO products(code,name,category,description,base_premium,requires_underwriting,min_age,max_age) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name RETURNING id`, [code, name, cat, desc, base, uw, minAge, maxAge])).rows[0].id as string;
  const cov = (pid: string, code: string, name: string, desc: string, min: string, max: string, ded: string, rate: string, mand = false) =>
    query(`INSERT INTO coverages(product_id,code,name,description,min_limit,max_limit,default_deductible,rate,mandatory) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (product_id, code) DO NOTHING`, [pid, code, name, desc, min, max, ded, rate, mand]);
  const excl = (pid: string, cause: string, desc: string) =>
    query(`INSERT INTO exclusions(product_id, cause_code, description) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM exclusions WHERE product_id=$1 AND cause_code=$2)`, [pid, cause, desc]);

  const auto = await prod('AUTO-STD', 'Auto Shield', 'auto', 'Comprehensive motor cover: collision, theft and fire.', '180.00', false);
  await cov(auto, 'COLLISION', 'Collision damage', 'Damage to your vehicle in a collision.', '5000.00', '100000.00', '500.00', '0.02000', true);
  await cov(auto, 'THEFT', 'Theft & fire', 'Theft of or fire damage to the vehicle.', '5000.00', '80000.00', '250.00', '0.01200');
  await cov(auto, 'LIABILITY', 'Third-party liability', 'Injury/damage to others.', '10000.00', '500000.00', '1000.00', '0.00600');
  await excl(auto, 'RACING', 'Motor racing or track events'); await excl(auto, 'WAR', 'War and civil unrest');

  const home = await prod('HOME-PLUS', 'Home Plus', 'home', 'Building and contents protection.', '120.00', false);
  await cov(home, 'BUILDING', 'Building', 'Fire, water damage and burglary to the building.', '50000.00', '1000000.00', '1000.00', '0.00300', true);
  await cov(home, 'CONTENTS', 'Contents', 'Household contents.', '5000.00', '200000.00', '500.00', '0.00800');
  await excl(home, 'FLOOD', 'Flood and storm surge'); await excl(home, 'WEAR_TEAR', 'Gradual wear and tear');

  const travel = await prod('TRAVEL-LITE', 'Travel Lite', 'travel', 'Short-trip cancellation and baggage cover.', '25.00', false);
  await cov(travel, 'TRIP', 'Trip cancellation', 'Non-refundable trip costs.', '1000.00', '25000.00', '100.00', '0.03000', true);
  await cov(travel, 'BAGGAGE', 'Baggage', 'Lost or delayed baggage.', '500.00', '5000.00', '50.00', '0.04000');
  await excl(travel, 'WAR', 'War and civil unrest');

  const health = await prod('HEALTH-BASIC', 'Health Basic', 'health', 'Hospitalization cover (always underwritten).', '300.00', true, 18, 65);
  await cov(health, 'HOSPITAL', 'Hospitalization', 'Inpatient hospital costs.', '10000.00', '300000.00', '1000.00', '0.01500', true);
  await excl(health, 'COSMETIC', 'Cosmetic procedures');
  return { agent };
}

export async function main() { await seed(); await pool.end(); }
