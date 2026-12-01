import { z } from 'zod';
import type { Db } from '../db';
import { badRequest, notFound, unprocessable } from '../errors';
import { cmp, moneySchema } from '../money';
import { premium } from '../integrations/premiumClient';

export const applicantSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  region: z.string().trim().min(2).max(20),
  priorClaims: z.number().int().min(0).max(50).default(0),
  nationalId: z.string().trim().min(4).max(20).optional(),
  riskClass: z.enum(['standard', 'elevated']).optional(),
});
export const selectionSchema = z.object({ coverageId: z.string().uuid(), limit: moneySchema, deductible: moneySchema });
export const pricingInput = z.object({
  productId: z.string().uuid(),
  applicant: applicantSchema,
  selections: z.array(selectionSchema).min(1).max(20),
  termStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  termEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type PricingInput = z.infer<typeof pricingInput>;

/** Validates selections against the product catalog (server-side, authoritative) and asks the premium service to rate. */
export async function priceQuote(db: Db, input: PricingInput, opts: { ruleVersion?: string; evaluationDate?: string; requestId?: string } = {}) {
  const { rows: pr } = await db.query('SELECT * FROM products WHERE id=$1 AND active', [input.productId]);
  const product = pr[0];
  if (!product) throw notFound('Product');
  const { rows: covs } = await db.query('SELECT * FROM coverages WHERE product_id=$1', [product.id]);
  const byId = new Map(covs.map((c: any) => [c.id, c]));
  const seen = new Set<string>();
  const lines = input.selections.map((s) => {
    const cov: any = byId.get(s.coverageId);
    if (!cov) throw badRequest(`Coverage ${s.coverageId} does not belong to this product`);
    if (seen.has(cov.id)) throw badRequest(`Coverage ${cov.code} selected twice`);
    seen.add(cov.id);
    if (cmp(s.limit, cov.min_limit) < 0 || cmp(s.limit, cov.max_limit) > 0)
      throw unprocessable('LIMIT_OUT_OF_RANGE', `Limit for ${cov.code} must be between ${cov.min_limit} and ${cov.max_limit}`);
    if (cmp(s.deductible, s.limit) >= 0) throw unprocessable('DEDUCTIBLE_TOO_HIGH', `Deductible for ${cov.code} must be below the limit`);
    return { cov, s };
  });
  for (const c of covs) if (c.mandatory && !seen.has(c.id)) throw unprocessable('MANDATORY_COVERAGE_MISSING', `Coverage ${c.code} is mandatory`);

  const result = await premium.quote({
    rule_version: opts.ruleVersion, evaluation_date: opts.evaluationDate,
    product_min_age: product.min_age, product_max_age: product.max_age, requires_underwriting: product.requires_underwriting,
    base_premium: product.base_premium,
    coverages: lines.map(({ cov, s }) => ({ code: cov.code, limit: s.limit, deductible: s.deductible, rate: cov.rate })),
    applicant: { date_of_birth: input.applicant.dateOfBirth, region: input.applicant.region, prior_claims: input.applicant.priorClaims, risk_class: input.applicant.riskClass ?? 'standard' },
    term_start: input.termStart, term_end: input.termEnd,
  }, opts.requestId);
  return { product, coverages: covs, result };
}
