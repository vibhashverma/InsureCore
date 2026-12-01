'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newKey, type ApiResult } from './api';

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  return useQuery<ApiResult<T>>({ queryKey: [path, ...deps], queryFn: () => api<T>(path!), enabled: !!path });
}

/** POST/PATCH helper that invalidates caches on success and attaches a fresh Idempotency-Key per submit. */
export function useAction<TBody = unknown, TRes = any>(path: string | ((b: TBody) => string), opts: { method?: string; idempotent?: boolean; invalidate?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation<ApiResult<TRes>, Error, TBody>({
    mutationFn: (body) => api<TRes>(typeof path === 'function' ? path(body) : path, { method: opts.method ?? 'POST', body: body as unknown, idempotencyKey: opts.idempotent ? newKey() : undefined }),
    onSuccess: () => { if (opts.invalidate !== false) void qc.invalidateQueries(); },
  });
}

export const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join('&')}` : '';
};
