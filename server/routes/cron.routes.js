import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { sendDailyAgenda } from '../services/daily-agenda.service.js';

export const cronRouter = Router();

/** Only Vercel Cron (or someone holding CRON_SECRET) may trigger these jobs. */
function requireCronSecret(req, _res, next) {
  const secret = env().cronSecret;
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ok = secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) throw new AppError(401, 'No autorizado.', { code: 'CRON_UNAUTHORIZED' });
  return next();
}

// GET /api/cron/daily-agenda — morning e-mail with today's appointments (once per day).
// ?force=1 sends it again, for a manual test.
cronRouter.get('/daily-agenda', requireCronSecret, async (req, res) => {
  res.json(await sendDailyAgenda({ force: req.query.force === '1' }));
});
