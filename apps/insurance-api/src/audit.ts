import type { Db } from './db';
import { query } from './db';
import type { Ctx } from './http';

/** Append-only audit record. Pass the transaction client so the audit row commits atomically with the change. */
export async function audit(db: Db | null, ctx: Ctx, action: string, entityType: string, entityId: string | null, detail: Record<string, unknown> = {}) {
  const sql = `INSERT INTO audit_logs(actor_id, actor_role, action, entity_type, entity_id, detail, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`;
  const params = [ctx.user?.id ?? null, ctx.user?.role ?? null, action, entityType, entityId, JSON.stringify(detail), ctx.requestId];
  if (db) await db.query(sql, params); else await query(sql, params);
}
