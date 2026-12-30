// Cloudflare Workers entry: the website (OpenNext build of Next.js), the API (Durable Object) and
// the scheduled WhatsApp jobs. Guide: docs/DESPLIEGUE-CLOUDFLARE.md

import site from '../.open-next/worker.js';
import { readCheck } from './alert.js';
import { apiObject } from './api-stub.js';
import { runBackup } from './backup.js';
import { BACKUP_CRON, HEALTH_PATH, jobFor, missingForJobs } from './jobs.js';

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

/** Emails when WhatsApp went down or came back. A problem here never stops the jobs. */
async function reportWhatsApp(env, check, now) {
  try {
    const result = await apiObject(env).watchWhatsApp(check, now);
    if (result.failed) console.error(`[alert] email not sent: ${result.failed}`);
    else if (result.missing && check.status === 'down') console.error(`[alert] nobody was told, not set: ${result.missing.join(', ')}`);
    else if (result.sent.length) console.log(`[alert] sent: ${result.sent.join(', ')}`);
  } catch (error) {
    console.error('[alert] failed', error?.message || error);
  }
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
    let status = 0;
    let body = '';
    try {
      const response = await apiObject(env).fetch(`${env.APP_URL}${path}`, { headers: { Authorization: `Bearer ${env.CRON_SECRET.trim()}` } });
      status = response.status;
      body = await response.text();
    } catch (error) {
      body = String(error?.message || error);
    }
    console[status >= 200 && status < 300 ? 'log' : 'error'](`[cron] ${path} ${status || 'failed'} ${body.slice(0, 300)}`);
    if (path === HEALTH_PATH) await reportWhatsApp(env, readCheck(status, body), controller.scheduledTime || Date.now());
  },
};
