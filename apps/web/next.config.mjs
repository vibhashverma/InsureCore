import path from 'node:path';
const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4100';

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../../'), // monorepo: trace deps from repo root
  // Same-origin proxy: browser talks to /api/v1/*, Next forwards to the Express API (no CORS, API not exposed to the browser directly).
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }];
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ] }];
  },
};
