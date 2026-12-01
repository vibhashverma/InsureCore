import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { quoteVisible } from '../access';
import { pool, query, tx } from '../db';
import { applicantSchema, priceQuote, pricingInput } from '../domain/pricing';
import { conflict, forbidden, notFound, unprocessable } from '../errors';
import { pageQuery, paged, route } from '../http';
import { config } from '../config';
import { notify } from '../notifications';

export const router = Router();

async function loadQuote(db: { query: any }, req: any, id: string, lock = false) {
  const p = quoteVisible(req.ctx.user, 'q', 2);
  const { rows } = await db.query(`SELECT q.* FROM quotes q WHERE q.id=$1 AND ${p.sql} ${lock ? 'FOR UPDATE OF q' : ''}`, [id, ...p.params]);
  if (!rows[0]) throw notFound('Quote'); // 404 (not 403) so existence of other users' quotes is not revealed
  return rows[0];
}
const present = (q: any) => ({ ...q, effective_status: ['quoted', 'approved'].includes(q.status) && new Date(q.expires_at) < new Date() ? 'expired' : q.status });

function stripSensitive(q: any, role: string) {
  const out = present(q);
  if (role === 'finance_officer' || role === 'claims_officer') return out;
  return out;
}

route(router, { method: 'post', path: '/quotes', tag: 'Quotes', summary: 'Create a priced quote (premium calculated by the Python engine)', perm: 'quote:create',
  body: pricingInput.extend({ customerId: z.string().uuid().optional(), applicant: applicantSchema }) },
  async (req, res) => {
    const u = req.ctx.user!; const b = req.parsedBody;
    let customerId = u.id;
    if (u.role === 'agent') {
      if (!b.customerId) throw unprocessable('CUSTOMER_REQUIRED', 'Agents must specify customerId');
      const c = (await query(`SELECT id FROM users WHERE id=$1 AND role='policyholder' AND agent_id=$2`, [b.customerId, u.id])).rows[0];
      if (!c) throw forbidden('Customer is not assigned to you'); // agent scope violation
      customerId = c.id;
    } else if (b.customerId && b.customerId !== u.id) throw forbidden();
    if (u.role !== 'agent' && b.applicant.riskClass === 'elevated') throw forbidden('Only agents may set the risk class');

    const priced = await priceQuote(pool, b, { requestId: req.ctx.requestId });
    const r = priced.result;
    if (r.eligibility.status === 'ineligible') throw unprocessable('INELIGIBLE', 'Applicant is not eligible for this product', r.eligibility.reasons);
    const status = r.eligibility.status === 'referred' ? 'referred' : 'quoted';
    const row = await tx(async (c) => {
      const q = (await c.query(
        `INSERT INTO quotes(product_id, customer_id, agent_id, status, applicant, selections, term_start, term_end, premium, breakdown, rule_version, eligibility, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + make_interval(days => $13)) RETURNING *`,
        [b.productId, customerId, u.role === 'agent' ? u.id : (await c.query('SELECT agent_id FROM users WHERE id=$1', [customerId])).rows[0]?.agent_id ?? null,
         status, JSON.stringify(b.applicant), JSON.stringify(b.selections), b.termStart, b.termEnd, r.premium.premium,
         JSON.stringify(r.premium), r.rule_version, JSON.stringify(r.eligibility), config.quoteTtlDays])).rows[0];
      await c.query(`INSERT INTO quote_status_history(quote_id, to_status, actor_id) VALUES ($1,$2,$3)`, [q.id, status, u.id]);
      await audit(c, req.ctx, 'quote.create', 'quote', q.id, { premium: q.premium, ruleVersion: q.rule_version, status });
      await notify(c, customerId, `Quote ${q.number} ${status === 'referred' ? 'sent to underwriting' : 'ready'}`, `Premium ${q.premium} (rule ${q.rule_version}).`);
      return q;
    });
    res.status(201).json({ data: present(row) });
  });

const listQuery = pageQuery.extend({ status: z.string().optional() });
route(router, { method: 'get', path: '/quotes', tag: 'Quotes', summary: 'List visible quotes (paginated, filter by status)', perm: 'quote:read', query: listQuery },
  async (req, res) => {
    const q = req.parsedQuery; const p = quoteVisible(req.ctx.user!, 'q', 1);
    const where = `${p.sql} ${q.status ? `AND q.status = $${p.params.length + 1}` : ''}`;
    const params = [...p.params, ...(q.status ? [q.status] : [])];
    const total = (await query(`SELECT count(*)::int n FROM quotes q WHERE ${where}`, params)).rows[0].n;
    const { rows } = await query(`SELECT q.*, pr.name AS product_name FROM quotes q JOIN products pr ON pr.id=q.product_id WHERE ${where}
      ORDER BY q.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
    res.json(paged(rows.map((r) => stripSensitive(r, req.ctx.user!.role)), total, q));
  });

route(router, { method: 'get', path: '/quotes/:id', tag: 'Quotes', summary: 'Quote detail with status history', perm: 'quote:read' },
  async (req) => {
    const q = await loadQuote({ query }, req, req.params.id);
    const h = (await query('SELECT from_status, to_status, actor_id, reason, at FROM quote_status_history WHERE quote_id=$1 ORDER BY id', [q.id])).rows;
    return { ...present(q), history: h };
  });

route(router, { method: 'post', path: '/quotes/:id/accept', tag: 'Quotes', summary: 'Accept a quoted/approved quote (rejects if expired)', perm: 'quote:create', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const q = await loadQuote(c, req, req.params.id, true);
    if (['accepted', 'issued'].includes(q.status)) return present(q); // idempotent
    if (!['quoted', 'approved'].includes(q.status)) throw conflict('INVALID_QUOTE_STATE', `Quote in status '${q.status}' cannot be accepted`);
    if (new Date(q.expires_at) < new Date()) throw conflict('QUOTE_EXPIRED', 'Quote has expired; request a new quote');
    const up = (await c.query(`UPDATE quotes SET status='accepted' WHERE id=$1 RETURNING *`, [q.id])).rows[0];
    await c.query(`INSERT INTO quote_status_history(quote_id, from_status, to_status, actor_id) VALUES ($1,$2,'accepted',$3)`, [q.id, q.status, req.ctx.user!.id]);
    await audit(c, req.ctx, 'quote.accept', 'quote', q.id);
    return present(up);
  }));

route(router, { method: 'post', path: '/quotes/:id/decision', tag: 'Underwriting', summary: 'Underwriter decision on a referred quote', perm: 'quote:decide',
  body: z.object({ decision: z.enum(['approve', 'decline']), reason: z.string().trim().min(5).max(500) }) },
  async (req) => tx(async (c) => {
    const q = await loadQuote(c, req, req.params.id, true);
    const to = req.parsedBody.decision === 'approve' ? 'approved' : 'declined';
    if (q.status === to) return present(q); // idempotent replay
    if (q.status !== 'referred') throw conflict('INVALID_QUOTE_STATE', `Only referred quotes can be decided (current: ${q.status})`);
    const up = (await c.query(`UPDATE quotes SET status=$2, uw_decision=$2, uw_reason=$3, uw_by=$4 WHERE id=$1 RETURNING *`, [q.id, to, req.parsedBody.reason, req.ctx.user!.id])).rows[0];
    await c.query(`INSERT INTO quote_status_history(quote_id, from_status, to_status, actor_id, reason) VALUES ($1,'referred',$2,$3,$4)`, [q.id, to, req.ctx.user!.id, req.parsedBody.reason]);
    await audit(c, req.ctx, 'quote.underwriting_decision', 'quote', q.id, { decision: to, reason: req.parsedBody.reason });
    await notify(c, q.customer_id, `Underwriting ${to} for ${q.number}`, req.parsedBody.reason);
    return present(up);
  }));

route(router, { method: 'post', path: '/quotes/:id/issue', tag: 'Policies', summary: 'Issue a policy from an accepted quote (idempotent)', perm: 'quote:create' },
  async (req, res) => {
    const out = await tx(async (c) => {
      const q = await loadQuote(c, req, req.params.id, true);
      const existing = (await c.query('SELECT * FROM policies WHERE quote_id=$1', [q.id])).rows[0];
      if (existing) return { policy: existing, created: false };
      if (q.status !== 'accepted') throw conflict('INVALID_QUOTE_STATE', `Quote must be accepted before issuing (current: ${q.status})`);
      if (new Date(q.expires_at) < new Date()) throw conflict('QUOTE_EXPIRED', 'Quote has expired');
      const today = (await c.query('SELECT current_date::text AS d')).rows[0].d;
      if (q.term_start < today) throw conflict('TERM_ALREADY_STARTED', 'Requested effective date is in the past; request a new quote');
      const p = (await c.query(
        `INSERT INTO policies(quote_id, product_id, holder_id, agent_id, status, effective_date, expiration_date, premium, rule_version)
         VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8) RETURNING *`,
        [q.id, q.product_id, q.customer_id, q.agent_id, q.term_start, q.term_end, q.premium, q.rule_version])).rows[0];
      for (const s of q.selections) {
        await c.query('INSERT INTO policy_coverages(policy_id, coverage_id, limit_amount, deductible) VALUES ($1,$2,$3,$4)', [p.id, s.coverageId, s.limit, s.deductible]);
      }
      await c.query(`INSERT INTO insured_parties(policy_id, full_name, date_of_birth, relationship, national_id) VALUES ($1,$2,$3,'self',$4)`,
        [p.id, q.applicant.fullName, q.applicant.dateOfBirth, q.applicant.nationalId ?? null]);
      await c.query(`UPDATE quotes SET status='issued' WHERE id=$1`, [q.id]);
      await c.query(`INSERT INTO quote_status_history(quote_id, from_status, to_status, actor_id) VALUES ($1,'accepted','issued',$2)`, [q.id, req.ctx.user!.id]);
      await c.query(`INSERT INTO policy_status_history(policy_id, to_status, actor_id, reason) VALUES ($1,'active',$2,'issued')`, [p.id, req.ctx.user!.id]);
      await audit(c, req.ctx, 'policy.issue', 'policy', p.id, { quoteId: q.id, premium: p.premium, ruleVersion: p.rule_version });
      await notify(c, q.customer_id, `Policy ${p.number} issued`, `Coverage ${p.effective_date} to ${p.expiration_date}.`);
      return { policy: p, created: true };
    });
    res.status(out.created ? 201 : 200).json({ data: out.policy });
  });
