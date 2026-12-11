import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { env } from '../config/env.js';
import { currentInstant } from '../lib/clock.js';
import { AppError } from '../lib/errors.js';
import { ensureWebhook, runAgendaJob } from '../services/agenda.service.js';
import { runWhatsAppJob } from '../services/notification.service.js';
import { checkWhatsAppHealth } from '../services/whatsapp-health.service.js';

export const jobsRouter = Router();

/**
 * Mounted on /api/cron before the database connects: the job's time budget counts from here,
 * so a slow cold start cannot push the run past the function limit.
 */
export function markArrival(req, _res, next) {
  req.arrivedAt = currentInstant().getTime();
  return next();
}

const digest = (value) => createHash('sha256').update(String(value), 'utf8').digest();

/** Only the scheduler (cron-job.org) or someone holding CRON_SECRET may run these jobs. */
function requireCronSecret(req, _res, next) {
  const secret = env().cronSecret;
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  // Same-length digests: constant time for any input, and no throw on a length (or encoding) mismatch.
  const ok = secret.length >= 16 && timingSafeEqual(digest(given), digest(secret));
  if (!ok) throw new AppError(401, 'No autorizado.', { code: 'CRON_UNAUTHORIZED' });
  return next();
}

// Evolution did not answer (a free host waking up) or is still linking: 503 so the scheduler
// tries again in a few seconds instead of waiting for the next run.
const NOT_READY = new Set(['unreachable', 'connecting']);

// GET /api/cron/whatsapp — every 10 minutes: reminders before each appointment and retries of
// messages that could not go out. Safe to call any number of times (each message is stored once,
// and one that may already have arrived is never resent by itself).
jobsRouter.get('/whatsapp', requireCronSecret, async (req, res) => {
  const result = await runWhatsAppJob({ startedAt: req.arrivedAt });
  // Incoming replies (reconfirmations) need our webhook in Evolution: registered once, and again
  // only if the URL changes. Never fails the run.
  if (result.connection === 'open' && currentInstant().getTime() - req.arrivedAt < 9_000) {
    result.webhook = await ensureWebhook({ timeoutMs: 2_500 });
  }
  res.status(NOT_READY.has(result.connection) ? 503 : 200).json(result);
});

// GET /api/cron/whatsapp-health — every 5 minutes: 503 (the first hour of an outage) while WhatsApp is not open,
// so cron-job.org emails about it. Also keeps Evolution awake and reconnects a dropped session.
jobsRouter.get('/whatsapp-health', requireCronSecret, async (_req, res) => {
  const result = await checkWhatsAppHealth();
  // Down for more than an hour: 200 with ok:false (the email already went out; see ALERT_FOR_MS).
  res.status(result.ok || !result.alert ? 200 : 503).json(result);
});

// GET /api/cron/agenda — every day at 6:00 (Caracas): reads who reconfirmed (Gemini) and sends
// «Agenda de hoy» to the salon's own WhatsApp. Safe to call again: it goes out once per day.
jobsRouter.get('/agenda', requireCronSecret, async (req, res) => {
  const result = await runAgendaJob({ startedAt: req.arrivedAt });
  res.status(result.ok ? 200 : 503).json(result);
});
