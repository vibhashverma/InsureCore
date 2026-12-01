import { config } from './config';

const SENSITIVE = /(password|token|secret|authorization|national_?id|nationalId|dateOfBirth|date_of_birth|content_?base64|signature)/i;

export function redact(v: unknown, depth = 0): unknown {
  if (depth > 5 || v == null) return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? '[REDACTED]' : redact(val, depth + 1);
    }
    return out;
  }
  return v;
}

const levels = ['debug', 'info', 'warn', 'error'];
function emit(level: string, msg: string, fields?: Record<string, unknown>) {
  if (config.logLevel === 'silent') return;
  if (levels.indexOf(level) < levels.indexOf(config.logLevel)) return;
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...(redact(fields) as object) }) + '\n');
}

export const log = {
  debug: (m: string, f?: Record<string, unknown>) => emit('debug', m, f),
  info: (m: string, f?: Record<string, unknown>) => emit('info', m, f),
  warn: (m: string, f?: Record<string, unknown>) => emit('warn', m, f),
  error: (m: string, f?: Record<string, unknown>) => emit('error', m, f),
};
