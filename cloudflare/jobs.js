// Which job each Cron Trigger of wrangler.jsonc runs (the same calls cron-job.org makes).
// Times are UTC: 10:00 is 6:00 in Caracas. Pure, so the tests read it without Workers.

/** The job whose result decides the outage email (cloudflare/alert.js). */
export const HEALTH_PATH = '/api/cron/whatsapp-health';

export const JOBS = Object.freeze({
  '*/10 * * * *': '/api/cron/whatsapp',
  '*/5 * * * *': HEALTH_PATH,
  '0,10,20,30 10 * * *': '/api/cron/agenda',
});

/** The backup (cloudflare/backup.js): 23:50 in Caracas, and 23:55 in case the first run failed. */
export const BACKUP_CRON = '50,55 3 * * *';

export const jobFor = (cron) => JOBS[cron] || null;

/** Names (never values) of the secrets without which the jobs could not do anything. */
export function missingForJobs(env) {
  const missing = ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY'].filter((name) => !String(env[name] || '').trim());
  // The API rejects a shorter one (server/routes/jobs.routes.js).
  if (String(env.CRON_SECRET || '').trim().length < 16) missing.push('CRON_SECRET');
  return missing;
}
