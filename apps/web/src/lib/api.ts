export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) { super(message); }
}

export interface Tokens { accessToken: string; refreshToken: string }
const KEY = 'insurecore.tokens';
let tokens: Tokens | null = null;

// Trade-off (DECISIONS D-09): tokens live in sessionStorage (tab-scoped). A BFF with httpOnly cookies would be stronger against XSS.
export function loadTokens(): Tokens | null {
  if (tokens) return tokens;
  if (typeof window === 'undefined') return null;
  try { tokens = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null'); } catch { tokens = null; }
  return tokens;
}
export function saveTokens(t: Tokens | null) {
  tokens = t;
  if (typeof window === 'undefined') return;
  if (t) window.sessionStorage.setItem(KEY, JSON.stringify(t)); else window.sessionStorage.removeItem(KEY);
}

export interface ApiResult<T> { data: T; page?: { limit: number; offset: number; total: number }; replayed?: boolean; [k: string]: any }
export const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const t = loadTokens();
  if (!t) return false;
  refreshing ??= (async () => {
    const r = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: t.refreshToken }) });
    if (!r.ok) { saveTokens(null); return false; }
    const j = await r.json(); saveTokens({ accessToken: j.data.accessToken, refreshToken: j.data.refreshToken }); return true;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; idempotencyKey?: string; auth?: boolean } = {}, retried = false): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  const t = loadTokens();
  if (opts.auth !== false && t) headers.authorization = `Bearer ${t.accessToken}`;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method: opts.method ?? 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && opts.auth !== false && !retried && t && (await refresh())) return api<T>(path, opts, true);
  if (res.status === 204) return { data: undefined as T };
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? 'Something went wrong', e.details, e.requestId);
  }
  return json;
}

export async function download(path: string, filename: string) {
  const t = loadTokens();
  const res = await fetch(`/api/v1${path}`, { headers: t ? { authorization: `Bearer ${t.accessToken}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Download not permitted or not found');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}
