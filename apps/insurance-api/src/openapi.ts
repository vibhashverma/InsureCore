import { z } from 'zod';
import { registry } from './http';

/** OpenAPI 3.1 generated FROM the route registry (the same specs that drive validation/auth), so docs cannot drift.
 *  A test asserts every registered route appears here. */
export function buildOpenApi() {
  const paths: Record<string, any> = {};
  for (const r of registry) {
    const p = r.fullPath.replace(/:(\w+)/g, '{$1}');
    const params = [...r.fullPath.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    if (r.query) {
      const js: any = z.toJSONSchema(r.query as any, { io: 'input', unrepresentable: 'any' });
      for (const [name, schema] of Object.entries<any>(js.properties ?? {})) params.push({ name, in: 'query', required: (js.required ?? []).includes(name), schema } as any);
    }
    if (r.idempotencyKey) params.push({ name: 'Idempotency-Key', in: 'header', required: r.idempotencyKey === 'required', schema: { type: 'string' } } as any);
    const op: any = {
      tags: [r.tag], summary: r.summary, operationId: `${r.method}_${p.replace(/[^\w]+/g, '_')}`, parameters: params,
      security: r.auth === 'none' ? [] : r.auth === 'internal' ? [{ internalToken: [] }] : [{ bearerAuth: [] }],
      'x-required-permission': r.perm ?? null,
      responses: {
        '200': { description: 'Success. Body: { data, page? }' },
        '400': { $ref: '#/components/responses/Error' }, '401': { $ref: '#/components/responses/Error' },
        '403': { $ref: '#/components/responses/Error' }, '404': { $ref: '#/components/responses/Error' },
        '409': { $ref: '#/components/responses/Error' }, '422': { $ref: '#/components/responses/Error' },
      },
    };
    if (r.body) op.requestBody = { required: true, content: { 'application/json': { schema: z.toJSONSchema(r.body as any, { io: 'input', unrepresentable: 'any' }) } } };
    (paths[p] ??= {})[r.method] = op;
  }
  return {
    openapi: '3.1.0',
    info: { title: 'InsureCore API', version: '1.0.0', description: 'Insurance policy, underwriting and claims platform. Synthetic data only. Errors: { error: { code, message, details?, requestId } }. Money = decimal strings.' },
    servers: [{ url: 'http://localhost:4000' }],
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, internalToken: { type: 'apiKey', in: 'header', name: 'x-internal-token' } },
      responses: { Error: { description: 'Error', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } } } } } },
    },
  };
}
