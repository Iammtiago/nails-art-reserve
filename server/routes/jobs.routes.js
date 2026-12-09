import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { runWhatsAppJob } from '../services/notification.service.js';

export const jobsRouter = Router();

/** Only the scheduler (GitHub Actions) or someone holding CRON_SECRET may run these jobs. */
function requireCronSecret(req, _res, next) {
  const secret = env().cronSecret;
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ok = secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) throw new AppError(401, 'No autorizado.', { code: 'CRON_UNAUTHORIZED' });
  return next();
}

// GET /api/cron/whatsapp — every 10 minutes: reminders before each appointment and retries of
// messages that could not go out. Safe to call any number of times (each message exists once).
jobsRouter.get('/whatsapp', requireCronSecret, async (_req, res) => {
  res.json(await runWhatsAppJob());
});
