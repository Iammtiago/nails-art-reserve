// Cloudflare Workers entry: the website (OpenNext build of Next.js), the API (Durable Object) and
// the scheduled WhatsApp jobs. Guide: docs/DESPLIEGUE-CLOUDFLARE.md

import site from '../.open-next/worker.js';
import { apiObject } from './api-stub.js';
import { runBackup } from './backup.js';
import { BACKUP_CRON, jobFor, missingForJobs } from './jobs.js';

export { NailsApi } from './api-object.js';

/** What the app reads behind one trusted proxy. The visitor's own X-Forwarded-* never gets in. */
function forApi(request) {
  const headers = new Headers(request.headers);
  headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '127.0.0.1');
  headers.set('X-Forwarded-Proto', new URL(request.url).protocol.replace(':', ''));
  return new Request(request, { headers });
}

/** The nightly backup. If it fails, the run shows as failed in Cloudflare; the site does not notice. */
async function saveBackup(env) {
  const uri = String(env.MONGODB_URI || '').trim();
  if (!uri || !env.BACKUPS) throw new Error(`[backup] not set: ${uri ? 'BACKUPS' : 'MONGODB_URI'}`);
  const result = await runBackup({ uri, bucket: env.BACKUPS });
  console.log(`[backup] ${JSON.stringify(result)}`);
}

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return apiObject(env).fetch(forApi(request));
    return site.fetch(request, env, ctx);
  },

  /** Cron Triggers (wrangler.jsonc). Without WhatsApp configured it stops before opening anything. */
  async scheduled(controller, env) {
    if (controller.cron === BACKUP_CRON) {
      await saveBackup(env);
      return;
    }
    const missing = missingForJobs(env);
    if (missing.length) {
      console.log(`[cron] skipped, not set: ${missing.join(', ')}`);
      return;
    }
    const path = jobFor(controller.cron);
    if (!path) return;
    const response = await apiObject(env).fetch(`${env.APP_URL}${path}`, { headers: { Authorization: `Bearer ${env.CRON_SECRET.trim()}` } });
    const body = (await response.text()).slice(0, 300);
    console[response.ok ? 'log' : 'error'](`[cron] ${path} ${response.status} ${body}`);
  },
};
