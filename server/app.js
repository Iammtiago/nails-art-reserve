// Express REST API. Runs standalone (server/index.js) and inside Next.js
// (src/pages/api/[...path].js) as a Vercel Function.

import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { csrfGuard, errorHandler, notFoundHandler, requireAdmin, withDb } from './middleware/index.js';
import { adminRouter } from './routes/admin.routes.js';
import { appointmentsRouter } from './routes/appointments.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { jobsRouter, markArrival } from './routes/jobs.routes.js';
import { webhooksRouter } from './routes/webhooks.routes.js';
import { settingsRouter } from './routes/settings.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Vercel (and most hosts) sit behind one proxy: trust it for req.ip and req.protocol.
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );

  // Inside Next the API is same-origin; CORS only matters for `npm run api` in local dev.
  const origins = env().corsOrigins;
  if (origins.length) app.use(cors({ origin: origins, credentials: true }));

  // Only the settings form carries a logo (data URL, up to 2 MB); everything else is tiny.
  app.use('/api/settings', express.json({ limit: '4mb' }));
  // Evolution's message events carry small thumbnails even without media.
  app.use('/api/webhooks', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    // Real arrival time (not the test clock): the AI analysis sizes its wait to the function's maxDuration.
    req.receivedAt = Date.now();
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // The scheduled job's time budget starts before the database connects.
  app.use('/api/cron', markArrival);
  // Server-to-server (Evolution): no browser, so no CSRF header; the URL token guards it.
  app.use('/api/webhooks', withDb, webhooksRouter);
  app.use('/api', csrfGuard);
  app.use('/api', withDb);
  app.use('/api/auth', authRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/appointments', appointmentsRouter);
  app.use('/api/admin', requireAdmin, adminRouter);
  app.use('/api/cron', jobsRouter);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}
