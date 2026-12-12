import { Router } from 'express';
import { idParamSchema, whatsappTestSchema } from '../../shared/schemas.js';
import { connectInstance, logoutInstance, whatsappConfigured } from '../lib/evolution.js';
import { AppError } from '../lib/errors.js';
import { validate } from '../middleware/index.js';
import { rateLimit } from '../services/rate-limit.service.js';
import { pendingSummary, retryNotification, sendPendingNow, sendTestMessage, whatsappOverview } from '../services/notification.service.js';

// Mounted at /api/admin/whatsapp, behind requireAdmin.
export const whatsappRouter = Router();

function requireConfigured(_req, _res, next) {
  if (!whatsappConfigured()) {
    throw new AppError(503, 'WhatsApp todavía no está conectado al servidor (faltan las variables de Evolution API).', {
      code: 'WHATSAPP_NOT_CONFIGURED',
    });
  }
  return next();
}

// GET /api/admin/whatsapp — connection, switches, counters and the latest messages.
whatsappRouter.get('/', async (_req, res) => {
  res.json(await whatsappOverview());
});

// GET /api/admin/whatsapp/pending — how many messages «Enviar todos» would send (no call to
// WhatsApp, so other pages such as Citas can show it without waiting).
whatsappRouter.get('/pending', async (_req, res) => {
  res.json(await pendingSummary());
});

// POST /api/admin/whatsapp/send-pending — sends pending messages now, a few seconds apart.
// Body { scope: 'tomorrow' (default: only tomorrow's appointments, reminders included) | 'all' }.
// Answers { sent, failed, skipped, remaining, scope, date }; the panel calls again while some remain.
whatsappRouter.post(
  '/send-pending',
  requireConfigured,
  rateLimit({ bucket: 'whatsapp-send-pending', limit: 120, windowMs: 10 * 60 * 1000, message: 'Demasiados envíos seguidos. Espera unos minutos.' }),
  async (req, res) => {
    const scope = req.body?.scope === 'all' ? 'all' : 'tomorrow';
    const expectedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? req.body.date : null;
    // 9 s of sends: the login, the database and the connection check already used part of the
    // function's 15 s.
    res.json(await sendPendingNow({ budgetMs: 9_000, scope, expectedDate }));
  },
);

// POST /api/admin/whatsapp/connect — QR (and pairing code) to link the salon's phone.
whatsappRouter.post('/connect', requireConfigured, async (_req, res) => {
  res.json(await connectInstance());
});

// POST /api/admin/whatsapp/logout — unlinks the phone; messages stop until it is linked again.
whatsappRouter.post('/logout', requireConfigured, async (_req, res) => {
  res.json(await logoutInstance());
});

// POST /api/admin/whatsapp/test — sends a test message to a number.
whatsappRouter.post(
  '/test',
  requireConfigured,
  rateLimit({ bucket: 'whatsapp-test', limit: 10, windowMs: 10 * 60 * 1000, message: 'Demasiadas pruebas seguidas.' }),
  validate(whatsappTestSchema),
  async (req, res) => {
    res.json({ message: await sendTestMessage(req.valid.body.phone) });
  },
);

// POST /api/admin/whatsapp/messages/:id/retry — one more try for a failed message.
whatsappRouter.post('/messages/:id/retry', requireConfigured, validate(idParamSchema, 'params'), async (req, res) => {
  res.json({ message: await retryNotification(req.valid.params.id) });
});
