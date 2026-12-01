import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { maskNationalId, policyVisible } from '../access';
import { pool, query, tx } from '../db';
import { priceQuote } from '../domain/pricing';
import { conflict, notFound, unprocessable } from '../errors';
import { pageQuery, paged, route } from '../http';
import { moneySchema } from '../money';
import { notify } from '../notifications';

export const router = Router();

async function loadPolicy(db: { query: any }, req: any, id: string, lock = false) {
  const p = policyVisible(req.ctx.user, 'p', 2);
  const { rows } = await db.query(`SELECT p.* FROM policies p WHERE p.id=$1 AND ${p.sql} ${lock ? 'FOR UPDATE OF p' : ''}`, [id, ...p.params]);
  if (!rows[0]) throw notFound('Policy');
  return rows[0];
}
const effStatus = (p: any, today: string) => (p.status === 'active' && p.expiration_date <= today ? 'expired' : p.status);
const todayStr = async (db: { query: any } = pool) => (await db.query('SELECT current_date::text AS d')).rows[0].d as string;

route(router, { method: 'get', path: '/policies', tag: 'Policies', summary: 'List visible policies (paginated)', perm: 'policy:read', query: pageQuery.extend({ status: z.string().optional() }) },
  async (req, res) => {
    const q = req.parsedQuery; const p = policyVisible(req.ctx.user!, 'p', 1);
    const params = [...p.params, ...(q.status ? [q.status] : [])];
    const where = `${p.sql} ${q.status ? `AND p.status = $${p.params.length + 1}` : ''}`;
    const total = (await query(`SELECT count(*)::int n FROM policies p WHERE ${where}`, params)).rows[0].n;
    const { rows } = await query(`SELECT p.*, pr.name AS product_name FROM policies p JOIN products pr ON pr.id=p.product_id WHERE ${where} ORDER BY p.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
    const today = await todayStr();
    res.json(paged(rows.map((r) => ({ ...r, effective_status: effStatus(r, today) })), total, q));
  });

route(router, { method: 'get', path: '/policies/:id', tag: 'Policies', summary: 'Policy detail: coverages, insured parties (masked IDs), history', perm: 'policy:read' },
  async (req) => {
    const p = await loadPolicy({ query }, req, req.params.id);
    const [cov, ins, hist, end, prod] = await Promise.all([
      query(`SELECT pc.coverage_id, c.code, c.name, pc.limit_amount, pc.deductible FROM policy_coverages pc JOIN coverages c ON c.id=pc.coverage_id WHERE pc.policy_id=$1 ORDER BY c.code`, [p.id]),
      query('SELECT id, full_name, date_of_birth, relationship, national_id FROM insured_parties WHERE policy_id=$1', [p.id]),
      query('SELECT from_status, to_status, reason, at FROM policy_status_history WHERE policy_id=$1 ORDER BY id', [p.id]),
      query('SELECT id, type, change, premium_delta, status, effective_date, created_at FROM endorsements WHERE policy_id=$1 ORDER BY created_at DESC', [p.id]),
      query('SELECT name, code, category FROM products WHERE id=$1', [p.product_id]),
    ]);
    const owner = req.ctx.user!.id === p.holder_id;
    return {
      ...p, effective_status: effStatus(p, await todayStr()), product: prod.rows[0], coverages: cov.rows,
      insuredParties: ins.rows.map((i) => ({ ...i, national_id: maskNationalId(i.national_id, owner) })),
      history: hist.rows, endorsements: end.rows,
    };
  });

route(router, { method: 'post', path: '/policies/:id/cancel', tag: 'Policies', summary: 'Cancel a policy (idempotent)', perm: 'policy:manage',
  body: z.object({ reason: z.string().trim().min(3).max(300) }) },
  async (req) => tx(async (c) => {
    const p = await loadPolicy(c, req, req.params.id, true);
    if (p.status === 'cancelled') return p;
    if (p.status !== 'active') throw conflict('INVALID_POLICY_STATE', `Policy is ${p.status}`);
    const up = (await c.query(`UPDATE policies SET status='cancelled', cancelled_at=now(), cancel_reason=$2 WHERE id=$1 RETURNING *`, [p.id, req.parsedBody.reason])).rows[0];
    await c.query(`INSERT INTO policy_status_history(policy_id, from_status, to_status, actor_id, reason) VALUES ($1,'active','cancelled',$2,$3)`, [p.id, req.ctx.user!.id, req.parsedBody.reason]);
    await audit(c, req.ctx, 'policy.cancel', 'policy', p.id, { reason: req.parsedBody.reason });
    await notify(c, p.holder_id, `Policy ${p.number} cancelled`, req.parsedBody.reason);
    return up;
  }));

// ---------- renewal ----------
route(router, { method: 'post', path: '/policies/:id/renew', tag: 'Renewals', summary: 'Renew an active policy (window: 60 days before expiry). Re-rated under the CURRENT rule version; the old policy keeps its own.', perm: 'policy:manage' },
  async (req, res) => {
    const out = await tx(async (c) => {
      const p = await loadPolicy(c, req, req.params.id, true);
      const prev = (await c.query('SELECT * FROM policies WHERE renewed_from=$1', [p.id])).rows[0];
      if (prev) return { policy: prev, created: false };
      if (p.status !== 'active') throw conflict('INVALID_POLICY_STATE', `Only active policies can be renewed (current: ${p.status})`);
      const today = await todayStr(c);
      const windowStart = (await c.query(`SELECT ($1::date - 60)::text AS d`, [p.expiration_date])).rows[0].d;
      if (today < windowStart) throw conflict('RENEWAL_WINDOW_NOT_OPEN', `Renewal opens on ${windowStart}`);
      if (today > p.expiration_date) throw conflict('POLICY_EXPIRED', 'Policy has already expired; request a new quote');
      const q0 = (await c.query('SELECT * FROM quotes WHERE id=$1', [p.quote_id])).rows[0];
      const cov = (await c.query('SELECT coverage_id, limit_amount, deductible FROM policy_coverages WHERE policy_id=$1', [p.id])).rows;
      const termEnd = (await c.query(`SELECT ($1::date + interval '1 year')::date::text AS d`, [p.expiration_date])).rows[0].d;
      const priced = await priceQuote(c, {
        productId: p.product_id, applicant: { ...q0.applicant, priorClaims: q0.applicant.priorClaims ?? 0 },
        selections: cov.map((x) => ({ coverageId: x.coverage_id, limit: x.limit_amount, deductible: x.deductible })),
        termStart: p.expiration_date, termEnd,
      }, { evaluationDate: today, requestId: req.ctx.requestId });
      if (priced.result.eligibility.status !== 'eligible') throw conflict('RENEWAL_NOT_AUTOMATIC', 'Renewal requires underwriting; request a new quote', priced.result.eligibility);
      const pr = priced.result;
      const q = (await c.query(
        `INSERT INTO quotes(product_id, customer_id, agent_id, status, applicant, selections, term_start, term_end, premium, breakdown, rule_version, eligibility, expires_at)
         VALUES ($1,$2,$3,'issued',$4,$5,$6,$7,$8,$9,$10,$11, now()) RETURNING id`,
        [p.product_id, p.holder_id, p.agent_id, JSON.stringify(q0.applicant), JSON.stringify(cov.map((x) => ({ coverageId: x.coverage_id, limit: x.limit_amount, deductible: x.deductible }))),
         p.expiration_date, termEnd, pr.premium.premium, JSON.stringify(pr.premium), pr.rule_version, JSON.stringify(pr.eligibility)])).rows[0];
      const np = (await c.query(
        `INSERT INTO policies(quote_id, product_id, holder_id, agent_id, status, effective_date, expiration_date, premium, rule_version, renewed_from)
         VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8,$9) RETURNING *`,
        [q.id, p.product_id, p.holder_id, p.agent_id, p.expiration_date, termEnd, pr.premium.premium, pr.rule_version, p.id])).rows[0];
      for (const x of cov) await c.query('INSERT INTO policy_coverages VALUES ($1,$2,$3,$4)', [np.id, x.coverage_id, x.limit_amount, x.deductible]);
      await c.query(`INSERT INTO insured_parties(policy_id, full_name, date_of_birth, relationship, national_id) SELECT $1, full_name, date_of_birth, relationship, national_id FROM insured_parties WHERE policy_id=$2`, [np.id, p.id]);
      await c.query(`INSERT INTO policy_status_history(policy_id, to_status, actor_id, reason) VALUES ($1,'active',$2,'renewal of ' || $3)`, [np.id, req.ctx.user!.id, p.number]);
      await audit(c, req.ctx, 'policy.renew', 'policy', np.id, { from: p.id, oldRule: p.rule_version, newRule: np.rule_version, premium: np.premium });
      await notify(c, p.holder_id, `Policy ${p.number} renewed as ${np.number}`, `New premium ${np.premium} (rule ${np.rule_version}).`);
      return { policy: np, created: true };
    });
    res.status(out.created ? 201 : 200).json({ data: out.policy });
  });

// ---------- endorsements ----------
const endorseBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('limit_change'), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), change: z.object({ coverageId: z.string().uuid(), newLimit: moneySchema }) }),
  z.object({ type: z.literal('add_insured'), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), change: z.object({ fullName: z.string().min(2).max(120), dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), relationship: z.enum(['spouse', 'child', 'parent', 'other']) }) }),
]);

route(router, { method: 'post', path: '/policies/:id/endorsements', tag: 'Endorsements', summary: 'Request a mid-term change (limit_change | add_insured). Premium delta is computed by the engine under the policy\'s PINNED rule version.', perm: 'policy:manage', body: endorseBody },
  async (req, res) => {
    const b = req.parsedBody; const u = req.ctx.user!;
    const e = await tx(async (c) => {
      const p = await loadPolicy(c, req.params.id ? req : req, req.params.id, true);
      if (p.status !== 'active') throw conflict('INVALID_POLICY_STATE', `Policy is ${p.status}`);
      const today = await todayStr(c);
      if (b.effectiveDate < today || b.effectiveDate < p.effective_date || b.effectiveDate >= p.expiration_date)
        throw unprocessable('INVALID_EFFECTIVE_DATE', 'Effective date must be today or later and inside the policy term');
      let delta = '0.00';
      if (b.type === 'limit_change') {
        const cov = (await c.query('SELECT coverage_id, limit_amount, deductible FROM policy_coverages WHERE policy_id=$1', [p.id])).rows;
        if (!cov.some((x) => x.coverage_id === b.change.coverageId)) throw unprocessable('COVERAGE_NOT_ON_POLICY', 'Coverage is not part of this policy');
        const q0 = (await c.query('SELECT applicant FROM quotes WHERE id=$1', [p.quote_id])).rows[0];
        const mk = (limit?: string) => cov.map((x) => ({ coverageId: x.coverage_id, deductible: x.deductible, limit: x.coverage_id === b.change.coverageId && limit ? limit : x.limit_amount }));
        const base = { productId: p.product_id, applicant: q0.applicant, termStart: p.effective_date, termEnd: p.expiration_date };
        // pinned: pricing uses the rule version stored on the policy, not the current one
        const opts = { ruleVersion: p.rule_version, evaluationDate: p.effective_date, requestId: req.ctx.requestId };
        const oldP = await priceQuote(c, { ...base, selections: mk() }, opts);
        const newP = await priceQuote(c, { ...base, selections: mk(b.change.newLimit) }, opts);
        if (newP.result.eligibility.status === 'ineligible') throw unprocessable('INELIGIBLE', 'Change not eligible', newP.result.eligibility.reasons);
        delta = (await c.query(
          `SELECT round(($1::numeric - $2::numeric) * ($3::date - $4::date)::numeric / ($3::date - $5::date)::numeric, 2)::text AS d`,
          [newP.result.premium.premium, oldP.result.premium.premium, p.expiration_date, b.effectiveDate, p.effective_date])).rows[0].d;
      }
      const row = (await c.query(`INSERT INTO endorsements(policy_id, type, change, premium_delta, requested_by, effective_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [p.id, b.type, JSON.stringify(b.change), delta, u.id, b.effectiveDate])).rows[0];
      await audit(c, req.ctx, 'endorsement.request', 'endorsement', row.id, { policyId: p.id, type: b.type, premiumDelta: delta });
      return row;
    });
    res.status(201).json({ data: e });
  });

route(router, { method: 'get', path: '/endorsements', tag: 'Endorsements', summary: 'Endorsements visible to me (underwriters: pending queue)', perm: 'policy:read', query: pageQuery.extend({ status: z.string().optional() }) },
  async (req, res) => {
    const q = req.parsedQuery; const p = policyVisible(req.ctx.user!, 'p', 1);
    const params = [...p.params, ...(q.status ? [q.status] : [])];
    const where = `${p.sql} ${q.status ? `AND e.status = $${p.params.length + 1}` : ''}`;
    const total = (await query(`SELECT count(*)::int n FROM endorsements e JOIN policies p ON p.id=e.policy_id WHERE ${where}`, params)).rows[0].n;
    const { rows } = await query(`SELECT e.*, p.number AS policy_number FROM endorsements e JOIN policies p ON p.id=e.policy_id WHERE ${where} ORDER BY e.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
    res.json(paged(rows, total, q));
  });

route(router, { method: 'post', path: '/endorsements/:id/decision', tag: 'Endorsements', summary: 'Underwriter approves (applies) or rejects an endorsement (idempotent)', perm: 'endorsement:decide',
  body: z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().min(3).max(300) }) },
  async (req) => tx(async (c) => {
    const e = (await c.query('SELECT * FROM endorsements WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!e) throw notFound('Endorsement');
    const p = (await c.query('SELECT * FROM policies WHERE id=$1 FOR UPDATE', [e.policy_id])).rows[0];
    const target = req.parsedBody.decision === 'approve' ? 'applied' : 'rejected';
    if (e.status === target) return e;
    if (e.status !== 'requested') throw conflict('INVALID_ENDORSEMENT_STATE', `Endorsement already ${e.status}`);
    if (target === 'applied') {
      if (p.status !== 'active') throw conflict('INVALID_POLICY_STATE', `Policy is ${p.status}`);
      if (e.type === 'limit_change') {
        await c.query('UPDATE policy_coverages SET limit_amount=$3 WHERE policy_id=$1 AND coverage_id=$2', [p.id, e.change.coverageId, e.change.newLimit]);
        await c.query('UPDATE policies SET premium = premium + $2 WHERE id=$1', [p.id, e.premium_delta]);
      } else if (e.type === 'add_insured') {
        await c.query(`INSERT INTO insured_parties(policy_id, full_name, date_of_birth, relationship) VALUES ($1,$2,$3,$4)`, [p.id, e.change.fullName, e.change.dateOfBirth, e.change.relationship]);
      }
    }
    const up = (await c.query(`UPDATE endorsements SET status=$2, decided_by=$3, decision_reason=$4 WHERE id=$1 RETURNING *`, [e.id, target, req.ctx.user!.id, req.parsedBody.reason])).rows[0];
    await audit(c, req.ctx, 'endorsement.decision', 'endorsement', e.id, { decision: target, reason: req.parsedBody.reason });
    await notify(c, p.holder_id, `Endorsement ${target}`, req.parsedBody.reason);
    return up;
  }));
