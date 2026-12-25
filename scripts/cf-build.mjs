// Builds the site for Cloudflare: `npm run cf:build`. CF_BUILD=1 tells next.config.mjs to leave the
// API and MongoDB out of the web bundle. A script, so it works the same on Windows and Linux.
// It uses .next and .open-next: stop `next dev` first. It publishes nothing.

import { spawnSync } from 'node:child_process';

if (process.env.NEXT_DIST_DIR) {
  console.error('NEXT_DIST_DIR está definido: OpenNext solo lee .next. Quítalo para esta compilación.');
  process.exit(1);
}
const result = spawnSync('npx opennextjs-cloudflare build', { stdio: 'inherit', shell: true, env: { ...process.env, CF_BUILD: '1' } });
process.exit(result.status ?? 1);
