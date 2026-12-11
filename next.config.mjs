/** @type {import('next').NextConfig} */
const nextConfig = {
  // Local only: a second dev server in the same folder needs its own build dir (see .claude/launch.json).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  // Server-only packages loaded by the Express API mounted in src/pages/api.
  serverExternalPackages: ['mongoose', 'mongodb', 'mongodb-memory-server-core', 'qrcode', '@napi-rs/canvas'],
  // The WhatsApp ticket image (server/lib/ticket-image.js) reads its fonts and the default logo
  // from disk at run time, so they are copied into the API function.
  outputFileTracingIncludes: {
    '/api/**': ['./server/assets/fonts/**', './public/logo.png'],
  },
  // Local-only folders: the in-memory MongoDB files (.data) are locked while `npm run dev` runs
  // and must never be traced into a serverless bundle.
  outputFileTracingExcludes: {
    '*': ['.data/**', 'scripts/**', 'docs/**', 'server/test/**', 'shared/test/**'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
      {
        source: '/admin/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
    ];
  },
};

export default nextConfig;
