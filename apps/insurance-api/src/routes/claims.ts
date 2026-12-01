import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit';
import { claimVisible, policyVisible, serializeClaim } from '../access';
import { config } from '../config';
import { pool, query, tx } from '../db';
import { conflict, forbidden, notFound, unprocessable } from '../errors';
import { pageQuery, paged, route } from '../http';
import { positiveMoney } from '../money';
import { notify } from '../notifications';
import { computeEligibility, evidenceStatus, openSettlement, requiredEvidence } from '../claims/service';
import { transition, STATES, TRANSITIONS } from '../claims/stateMachine';

export const router = Router();

async function loadClaim(db: { query: any }, req: any, id: string, lock = false) {
  const p = claimVisible(req.ctx.user, 'c', 2);
  const { rows } = await db.query(`SELECT c.* FROM claims c WHERE c.id=$1 AND ${p.sql} ${lock ? 'FOR UPDATE OF c' : ''}`, [id, ...p.params]);
  if (!rows[0]) throw notFound('Claim'); // 404: do not reveal other users' claims
  return rows[0];
}
const idemKey = (req: any) => (req.header('idempotency-key') as string | undefined)?.slice(0, 100);
const mustBeAssignee = (claim: any, req: any) => {
  if (claim.assigned_to !== req.ctx.user.id) throw forbidden('Claim is not assigned to you');
};

const createBody = z.object({
  policyId: z.string().uuid(), coverageId: z.string().uuid(), causeCode: z.string().regex(/^[A-Z_]{3,30}$/),
  lossDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amountClaimed: positiveMoney, description: z.string().trim().min(5).max(2000),
});

route(router, { method: 'post', path: '/claims', tag: 'Claims', summary: 'Create a draft claim (duplicate claims for the same policy/coverage/cause/loss date are rejected)', perm: 'claim:submit', body: createBody, idempotencyKey: 'optional' },
  async (req, res) => {
    const b = req.parsedBody; const u = req.ctx.user!; const key = idemKey(req);
    const pp = policyVisible(u, 'p', 2);
    const pol = (await query(`SELECT p.* FROM policies p WHERE p.id=$1 AND ${pp.sql}`, [b.policyId, ...pp.params])).rows[0];
    if (!pol) throw notFound('Policy');
    if (key) {
      const ex = (await query('SELECT * FROM claims WHERE claimant_id=$1 AND submit_key=$2', [pol.holder_id, key])).rows[0];
      if (ex) return res.status(200).json({ data: serializeClaim(ex, u), replayed: true });
    }
    const today = (await query('SELECT current_date::text d')).rows[0].d;
    if (b.lossDate > today) throw unprocessable('LOSS_DATE_IN_FUTURE', 'Loss date cannot be in the future');
    try {
      const claim = await tx(async (c) => {
        const cl = (await c.query(
          `INSERT INTO claims(policy_id, claimant_id, coverage_id, cause_code, loss_date, amount_claimed, description, status, submit_key, rule_version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'Draft',$8,$9) RETURNING *`,
          [pol.id, pol.holder_id, b.coverageId, b.causeCode, b.lossDate, b.amountClaimed, b.description, key ?? null, pol.rule_version])).rows[0];
        await c.query(`INSERT INTO claim_events(claim_id, to_state, actor_id, actor_role, reason, request_id) VALUES ($1,'Draft',$2,$3,'created',$4)`, [cl.id, u.id, u.role, req.ctx.requestId]);
        await audit(c, req.ctx, 'claim.create', 'claim', cl.id, { amount: b.amountClaimed, cause: b.causeCode });
        return cl;
      });
      res.status(201).json({ data: serializeClaim(claim, u) });
    } catch (e: any) {
      if (e.code === '23505' && String(e.constraint).includes('dedupe')) throw conflict('DUPLICATE_CLAIM', 'A claim for this policy, coverage, cause and loss date already exists');
      if (e.code === '23503') throw unprocessable('INVALID_REFERENCE', 'Unknown coverage');
      throw e;
    }
  });

route(router, { method: 'post', path: '/claims/:id/submit', tag: 'Claims', summary: 'Submit a draft: runs eligibility + completeness checks and routes to Incomplete or Pending Assignment', perm: 'claim:submit', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true);
    if (claim.status !== 'Draft') return serializeClaim(claim, req.ctx.user!); // idempotent re-submit
    const { calc, policy } = await computeEligibility(c, claim, req.ctx.requestId);
    await transition(c, req.ctx, claim.id, 'Submitted', { patch: { eligibility: calc, rule_version: policy.rule_version }, reason: calc.eligible ? 'Submitted' : `Submitted; eligibility flags: ${calc.reasons.join(', ')}` });
    const ev = await evidenceStatus(c, claim);
    const { claim: out } = await transition(c, req.ctx, claim.id, ev.complete ? 'Pending Assignment' : 'Incomplete', { system: true, reason: ev.complete ? 'Evidence complete' : `Missing evidence: ${ev.missing.join(', ')}` });
    await audit(c, req.ctx, 'claim.submit', 'claim', claim.id, { eligible: calc.eligible, missing: ev.missing });
    await notify(c, claim.claimant_id, `Claim ${claim.number} submitted`, ev.complete ? 'Your claim is awaiting assignment.' : `Please upload: ${ev.missing.join(', ')}`);
    return serializeClaim(out, req.ctx.user!);
  }));

route(router, { method: 'get', path: '/claims', tag: 'Claims', summary: 'List visible claims (paginated; filter by status / mine)', perm: 'claim:read',
  query: pageQuery.extend({ status: z.string().optional(), assignedToMe: z.enum(['true', 'false']).optional() }) },
  async (req, res) => {
    const q = req.parsedQuery; const u = req.ctx.user!; const p = claimVisible(u, 'c', 1);
    const params: unknown[] = [...p.params]; let where = p.sql;
    if (q.status) { params.push(q.status); where += ` AND c.status = $${params.length}`; }
    if (q.assignedToMe === 'true') { params.push(u.id); where += ` AND c.assigned_to = $${params.length}`; }
    const total = (await query(`SELECT count(*)::int n FROM claims c WHERE ${where}`, params)).rows[0].n;
    const { rows } = await query(`SELECT c.*, po.number AS policy_number FROM claims c JOIN policies po ON po.id=c.policy_id WHERE ${where} ORDER BY c.created_at DESC LIMIT ${q.limit} OFFSET ${q.offset}`, params);
    res.json(paged(rows.map((r) => serializeClaim(r, u)), total, q));
  });

route(router, { method: 'get', path: '/claims/:id', tag: 'Claims', summary: 'Claim detail: timeline, evidence checklist, assessments, appeal, settlement', perm: 'claim:read' },
  async (req) => {
    const u = req.ctx.user!; const claim = await loadClaim({ query }, req, req.params.id);
    const [events, assess, appeal, settle, ev, docs, pol] = await Promise.all([
      query('SELECT id, from_state, to_state, actor_id, actor_role, reason, rule_version, at FROM claim_events WHERE claim_id=$1 ORDER BY id', [claim.id]),
      query('SELECT id, version, officer_id, summary, covered_amount, calculation, recommendation, created_at FROM assessments WHERE claim_id=$1 ORDER BY version', [claim.id]),
      query('SELECT id, status, reason, outcome_reason, created_at FROM appeals WHERE claim_id=$1', [claim.id]),
      query('SELECT id, amount, status, paid_at, reconciled_at FROM settlements WHERE claim_id=$1', [claim.id]),
      evidenceStatus({ query }, claim),
      ['policyholder', 'agent', 'claims_officer'].includes(u.role)
        ? query('SELECT id, kind, filename, content_type, size_bytes, status, version, created_at FROM documents WHERE claim_id=$1 ORDER BY created_at', [claim.id]) : Promise.resolve({ rows: [] }),
      query('SELECT number, effective_date, expiration_date, status FROM policies WHERE id=$1', [claim.policy_id]),
    ]);
    const showAssess = u.role !== 'policyholder' || ['Rejected', 'Approved', 'Settlement Pending', 'Paid', 'Closed'].includes(claim.status) || true;
    return {
      ...serializeClaim(claim, u), policy: pol.rows[0], timeline: events.rows, evidence: ev, documents: docs.rows,
      assessments: showAssess ? assess.rows.map((a) => (u.role === 'finance_officer' || u.role === 'administrator' ? { ...a, summary: undefined, calculation: undefined } : a)) : [],
      appeal: appeal.rows[0] ?? null, settlement: settle.rows[0] ?? null,
    };
  });

route(router, { method: 'get', path: '/claims-meta/state-machine', tag: 'Claims', summary: 'States and allowed transitions (documentation / UI)', perm: 'claim:read' },
  async () => ({ states: STATES, transitions: TRANSITIONS }));

route(router, { method: 'get', path: '/claims-meta/evidence-requirements/:cause', tag: 'Claims', summary: 'Required evidence kinds for a cause', perm: 'claim:read' },
  async (req) => ({ cause: req.params.cause, required: requiredEvidence(req.params.cause) }));

// ---------- officer workflow ----------
route(router, { method: 'post', path: '/claims/:id/assign', tag: 'Claims', summary: 'Assign / reassign to a claims officer', perm: 'claim:assign', idempotencyKey: 'optional',
  body: z.object({ officerId: z.string().uuid() }) },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true);
    const off = (await c.query(`SELECT id FROM users WHERE id=$1 AND role='claims_officer' AND active`, [req.parsedBody.officerId])).rows[0];
    if (!off) throw unprocessable('INVALID_OFFICER', 'Target must be an active claims officer');
    if (claim.status === 'Assigned' && claim.assigned_to === off.id) return claim; // idempotent
    if (claim.status === 'Assigned' && claim.assigned_to !== req.ctx.user!.id) throw forbidden('Only the current assignee can reassign');
    const { claim: out } = await transition(c, req.ctx, claim.id, 'Assigned', { patch: { assigned_to: off.id }, idempotencyKey: idemKey(req), reason: `Assigned to ${off.id}` });
    await audit(c, req.ctx, 'claim.assign', 'claim', claim.id, { to: off.id });
    return out;
  }));

route(router, { method: 'post', path: '/claims/:id/start-review', tag: 'Claims', summary: 'Assignee starts review', perm: 'claim:review', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true); mustBeAssignee(claim, req);
    return (await transition(c, req.ctx, claim.id, 'Under Review', { idempotencyKey: idemKey(req) })).claim;
  }));

route(router, { method: 'post', path: '/claims/:id/request-evidence', tag: 'Claims', summary: 'Ask the claimant for more evidence', perm: 'claim:review', idempotencyKey: 'optional',
  body: z.object({ reason: z.string().trim().min(5).max(500) }) },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true); mustBeAssignee(claim, req);
    const out = (await transition(c, req.ctx, claim.id, 'Awaiting Evidence', { reason: req.parsedBody.reason, idempotencyKey: idemKey(req) }));
    if (!out.replayed) await notify(c, claim.claimant_id, `More evidence needed for ${claim.number}`, req.parsedBody.reason);
    return out.claim;
  }));

route(router, { method: 'post', path: '/claims/:id/assessment', tag: 'Assessment', summary: 'Record assessment (engine-calculated covered amount); moves Under Review -> Assessment Complete', perm: 'claim:review', idempotencyKey: 'optional',
  body: z.object({ summary: z.string().trim().min(10).max(2000), recommendation: z.enum(['approve', 'reject']) }) },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true); mustBeAssignee(claim, req);
    const key = idemKey(req);
    if (claim.status === 'Under Review') {
      const ev = await evidenceStatus(c, claim);
      if (!ev.complete) throw unprocessable('EVIDENCE_INCOMPLETE', 'Required evidence is missing; request it first', { missing: ev.missing });
    }
    const first = await transition(c, req.ctx, claim.id, 'Assessment Pending', { idempotencyKey: key && `${key}:a` });
    if (first.replayed && claim.status !== 'Assessment Pending') {
      const last = (await c.query('SELECT * FROM assessments WHERE claim_id=$1 ORDER BY version DESC LIMIT 1', [claim.id])).rows[0];
      return last ?? first.claim;
    }
    const { calc } = await computeEligibility(c, claim, req.ctx.requestId);
    if (req.parsedBody.recommendation === 'approve' && (!calc.eligible || calc.payable === '0.00'))
      throw unprocessable('NOT_ELIGIBLE_FOR_APPROVAL', 'Claim is not eligible for approval', calc.reasons);
    const version = (await c.query('SELECT COALESCE(max(version),0)+1 AS v FROM assessments WHERE claim_id=$1', [claim.id])).rows[0].v;
    const a = (await c.query(`INSERT INTO assessments(claim_id, officer_id, version, summary, covered_amount, calculation, recommendation) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [claim.id, req.ctx.user!.id, version, req.parsedBody.summary, calc.payable, JSON.stringify(calc), req.parsedBody.recommendation])).rows[0];
    await transition(c, req.ctx, claim.id, 'Assessment Complete', { idempotencyKey: key && `${key}:b`, reason: `Recommendation: ${req.parsedBody.recommendation}`, patch: { eligibility: calc } });
    await audit(c, req.ctx, 'claim.assess', 'claim', claim.id, { version, covered: calc.payable, recommendation: req.parsedBody.recommendation });
    return a;
  }));

route(router, { method: 'post', path: '/claims/:id/decision', tag: 'Claims', summary: 'Approve or reject. Approval re-checks eligibility, opens exactly one settlement. Concurrent/duplicate requests cannot approve twice.', perm: 'claim:review', idempotencyKey: 'optional',
  body: z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().min(5).max(1000) }) },
  async (req, res) => {
    const out = await tx(async (c) => {
      const claim = await loadClaim(c, req, req.params.id, true); // row lock serializes concurrent deciders
      mustBeAssignee(claim, req);
      const want = req.parsedBody.decision === 'approve' ? 'approved' : 'rejected';
      if (claim.decision) {
        if (claim.decision === want) return { claim, replayed: true };   // duplicate request => same answer, no second approval
        throw conflict('CLAIM_ALREADY_DECIDED', `Claim was already ${claim.decision}`);
      }
      if (want === 'approved') {
        const last = (await c.query('SELECT * FROM assessments WHERE claim_id=$1 ORDER BY version DESC LIMIT 1', [claim.id])).rows[0];
        if (!last || last.recommendation !== 'approve') throw unprocessable('ASSESSMENT_DOES_NOT_SUPPORT_APPROVAL', 'Latest assessment must recommend approval');
        // INC-3: evidence can become incomplete AFTER assessment (e.g. a file fails integrity processing), so re-check it here too
        const ev = await evidenceStatus(c, claim);
        if (!ev.complete) throw unprocessable('EVIDENCE_INCOMPLETE', 'Required evidence is missing or was rejected; request it before approving', { missing: ev.missing });
        const { calc } = await computeEligibility(c, claim, req.ctx.requestId); // re-check at decision time
        if (!calc.eligible || calc.payable === '0.00') throw unprocessable('NOT_ELIGIBLE_FOR_APPROVAL', 'Claim is no longer eligible for approval', calc.reasons);
        await transition(c, req.ctx, claim.id, 'Approved', { idempotencyKey: idemKey(req), reason: req.parsedBody.reason,
          patch: { decision: 'approved', decision_reason: req.parsedBody.reason, decided_by: req.ctx.user!.id, approved_amount: calc.payable, eligibility: calc } });
        await openSettlement(c, req.ctx, claim.id, calc.payable);
      } else {
        await transition(c, req.ctx, claim.id, 'Rejected', { idempotencyKey: idemKey(req), reason: req.parsedBody.reason,
          patch: { decision: 'rejected', decision_reason: req.parsedBody.reason, decided_by: req.ctx.user!.id } });
        await notify(c, claim.claimant_id, `Claim ${claim.number} rejected`, `${req.parsedBody.reason} You may appeal within ${config.claimAppealDays} days.`);
      }
      await audit(c, req.ctx, `claim.${want}`, 'claim', claim.id, { reason: req.parsedBody.reason });
      return { claim: (await c.query('SELECT * FROM claims WHERE id=$1', [claim.id])).rows[0], replayed: false };
    });
    res.status(out.replayed ? 200 : 201).json({ data: serializeClaim(out.claim, req.ctx.user!), replayed: out.replayed });
  });

// ---------- appeals ----------
route(router, { method: 'post', path: '/claims/:id/appeal', tag: 'Appeals', summary: 'File an appeal against a rejection (once per claim, within the appeal window)', perm: 'appeal:file', idempotencyKey: 'optional',
  body: z.object({ reason: z.string().trim().min(10).max(2000) }) },
  async (req, res) => {
    const out = await tx(async (c) => {
      const claim = await loadClaim(c, req, req.params.id, true);
      const ex = (await c.query('SELECT * FROM appeals WHERE claim_id=$1', [claim.id])).rows[0];
      if (ex) return { appeal: ex, created: false };
      if (claim.status !== 'Rejected') throw conflict('INVALID_TRANSITION', `Only rejected claims can be appealed (current: ${claim.status})`);
      const within = (await c.query(`SELECT (at > now() - make_interval(days => $2)) AS ok FROM claim_events WHERE claim_id=$1 AND to_state='Rejected' ORDER BY id DESC LIMIT 1`, [claim.id, config.claimAppealDays])).rows[0];
      if (!within?.ok) throw conflict('APPEAL_WINDOW_CLOSED', `Appeals must be filed within ${config.claimAppealDays} days of rejection`);
      await transition(c, req.ctx, claim.id, 'Appeal Submitted', { reason: req.parsedBody.reason, idempotencyKey: idemKey(req) });
      const a = (await c.query(`INSERT INTO appeals(claim_id, filed_by, reason) VALUES ($1,$2,$3) RETURNING *`, [claim.id, req.ctx.user!.id, req.parsedBody.reason])).rows[0];
      await audit(c, req.ctx, 'appeal.file', 'appeal', a.id, { claimId: claim.id });
      return { appeal: a, created: true };
    });
    res.status(out.created ? 201 : 200).json({ data: out.appeal });
  });

route(router, { method: 'post', path: '/claims/:id/appeal/start-review', tag: 'Appeals', summary: 'A DIFFERENT officer than the original decider takes the appeal (separation of duties)', perm: 'appeal:decide', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true);
    if (claim.status === 'Appeal Under Review' && claim.assigned_to === req.ctx.user!.id) return claim;
    if (claim.decided_by === req.ctx.user!.id) throw forbidden('The original decision-maker cannot review the appeal');
    const { claim: out } = await transition(c, req.ctx, claim.id, 'Appeal Under Review', { patch: { assigned_to: req.ctx.user!.id }, idempotencyKey: idemKey(req) });
    await c.query(`UPDATE appeals SET status='under_review', reviewer_id=$2 WHERE claim_id=$1`, [claim.id, req.ctx.user!.id]);
    await audit(c, req.ctx, 'appeal.start_review', 'claim', claim.id);
    return out;
  }));

route(router, { method: 'post', path: '/claims/:id/appeal/decision', tag: 'Appeals', summary: 'Decide the appeal. Approval re-checks eligibility and opens the single settlement.', perm: 'appeal:decide', idempotencyKey: 'optional',
  body: z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().min(5).max(1000) }) },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true); mustBeAssignee(claim, req);
    const ap = (await c.query('SELECT * FROM appeals WHERE claim_id=$1 FOR UPDATE', [claim.id])).rows[0];
    if (!ap) throw notFound('Appeal');
    const want = req.parsedBody.decision === 'approve' ? 'approved' : 'rejected';
    if (ap.status === want) return claim; // idempotent
    if (ap.status !== 'under_review') throw conflict('INVALID_TRANSITION', `Appeal is ${ap.status}`);
    if (want === 'approved') {
      const { calc } = await computeEligibility(c, claim, req.ctx.requestId);
      if (!calc.eligible || calc.payable === '0.00') throw unprocessable('NOT_ELIGIBLE_FOR_APPROVAL', 'Claim is not eligible even on appeal', calc.reasons);
      await transition(c, req.ctx, claim.id, 'Appeal Approved', { reason: req.parsedBody.reason, patch: { decision: 'approved', decision_reason: req.parsedBody.reason, decided_by: req.ctx.user!.id, approved_amount: calc.payable, eligibility: calc } });
      await openSettlement(c, req.ctx, claim.id, calc.payable);
    } else {
      await transition(c, req.ctx, claim.id, 'Appeal Rejected', { reason: req.parsedBody.reason });
      await notify(c, claim.claimant_id, `Appeal for ${claim.number} rejected`, req.parsedBody.reason);
    }
    await c.query(`UPDATE appeals SET status=$2, outcome_reason=$3 WHERE claim_id=$1`, [claim.id, want, req.parsedBody.reason]);
    await audit(c, req.ctx, `appeal.${want}`, 'claim', claim.id, { reason: req.parsedBody.reason });
    return (await c.query('SELECT * FROM claims WHERE id=$1', [claim.id])).rows[0];
  }));

route(router, { method: 'post', path: '/claims/:id/close', tag: 'Claims', summary: 'Close a rejected / appeal-rejected claim', perm: 'claim:review', idempotencyKey: 'optional' },
  async (req) => tx(async (c) => {
    const claim = await loadClaim(c, req, req.params.id, true); mustBeAssignee(claim, req);
    return (await transition(c, req.ctx, claim.id, 'Closed', { idempotencyKey: idemKey(req), reason: 'Closed by officer' })).claim;
  }));

void pool;
