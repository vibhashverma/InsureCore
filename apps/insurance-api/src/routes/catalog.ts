import { Router } from 'express';
import { z } from 'zod';
import { query, pool } from '../db';
import { pricingInput, priceQuote } from '../domain/pricing';
import { rateLimit, route } from '../http';
import { config } from '../config';
import { audit } from '../audit';
import { AppError, notFound } from '../errors';

export const router = Router();
router.use('/public/quote-preview', rateLimit('preview', 30, 60_000));

route(router, { method: 'get', path: '/products', tag: 'Catalog', summary: 'Public product catalog with coverages and exclusions', auth: 'none' },
  async () => {
    const [p, c, e] = await Promise.all([
      query('SELECT id, code, name, category, description, base_premium, min_age, max_age, requires_underwriting FROM products WHERE active ORDER BY name'),
      query('SELECT id, product_id, code, name, description, min_limit, max_limit, default_deductible, rate, mandatory FROM coverages ORDER BY code'),
      query('SELECT product_id, coverage_id, cause_code, description FROM exclusions'),
    ]);
    return p.rows.map((x) => ({ ...x, coverages: c.rows.filter((y) => y.product_id === x.id), exclusions: e.rows.filter((y) => y.product_id === x.id) }));
  });

route(router, { method: 'get', path: '/products/:id', tag: 'Catalog', summary: 'One product', auth: 'none' },
  async (req) => {
    const p = (await query('SELECT * FROM products WHERE id=$1 AND active', [req.params.id])).rows[0];
    if (!p) throw notFound('Product');
    const [c, e] = await Promise.all([query('SELECT * FROM coverages WHERE product_id=$1 ORDER BY code', [p.id]), query('SELECT * FROM exclusions WHERE product_id=$1', [p.id])]);
    return { ...p, coverages: c.rows, exclusions: e.rows };
  });

route(router, { method: 'post', path: '/public/quote-preview', tag: 'Catalog', summary: 'Anonymous, non-persisted premium estimate (rate limited)', auth: 'none', body: pricingInput },
  async (req) => {
    const r = await priceQuote(pool, req.parsedBody, { requestId: req.ctx.requestId });
    return { ruleVersion: r.result.rule_version, eligibility: r.result.eligibility, premium: r.result.premium, disclaimer: 'Estimate only. Synthetic data; not an offer of insurance.' };
  });

route(router, { method: 'get', path: '/rules', tag: 'Catalog', summary: 'Rating/eligibility rule versions', perm: 'quote:read' },
  async () => (await query('SELECT version, effective_from, status, notes FROM rule_versions ORDER BY version DESC')).rows);

// ---- admin: product management ----
const productBody = z.object({
  code: z.string().regex(/^[A-Z0-9-]{3,20}$/), name: z.string().min(2).max(80), category: z.string().min(2).max(30),
  description: z.string().min(2).max(500), basePremium: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/),
  minAge: z.number().int().min(0).max(120).default(18), maxAge: z.number().int().min(0).max(120).default(75),
  requiresUnderwriting: z.boolean().default(false),
}).refine((b) => b.minAge < b.maxAge, 'minAge must be below maxAge');

route(router, { method: 'post', path: '/admin/products', tag: 'Admin', summary: 'Create a product', perm: 'product:manage', body: productBody },
  async (req, res) => {
    const b = req.parsedBody;
    try {
      const r = await query(`INSERT INTO products(code,name,category,description,base_premium,min_age,max_age,requires_underwriting) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [b.code, b.name, b.category, b.description, b.basePremium, b.minAge, b.maxAge, b.requiresUnderwriting]);
      await audit(null, req.ctx, 'product.create', 'product', r.rows[0].id, { code: b.code });
      res.status(201).json({ data: r.rows[0] });
    } catch (e: any) { if (e.code === '23505') throw new AppError(409, 'DUPLICATE_PRODUCT', 'Product code already exists'); throw e; }
  });

route(router, { method: 'patch', path: '/admin/products/:id', tag: 'Admin', summary: 'Activate/deactivate or update a product', perm: 'product:manage',
  body: z.object({ active: z.boolean().optional(), description: z.string().min(2).max(500).optional() }) },
  async (req) => {
    const b = req.parsedBody;
    const r = await query(`UPDATE products SET active = COALESCE($2, active), description = COALESCE($3, description) WHERE id=$1 RETURNING *`, [req.params.id, b.active ?? null, b.description ?? null]);
    if (!r.rows[0]) throw notFound('Product');
    await audit(null, req.ctx, 'product.update', 'product', req.params.id, b);
    return r.rows[0];
  });

void config;
