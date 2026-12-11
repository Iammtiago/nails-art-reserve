import { Router } from 'express';
import { AppError } from '../lib/errors.js';
import { handleWebhook, validWebhookToken } from '../services/agenda.service.js';

// Mounted at /api/webhooks before the CSRF guard: Evolution is a server, not a browser.
export const webhooksRouter = Router();

// POST /api/webhooks/whatsapp/:token — incoming WhatsApp messages from Evolution. The token is
// derived from EVOLUTION_API_KEY (see agenda.service.js); the job registers this URL by itself.
webhooksRouter.post('/whatsapp/:token', async (req, res) => {
  if (!validWebhookToken(req.params.token)) throw new AppError(404, 'No encontrado.', { code: 'NOT_FOUND' });
  try {
    res.json({ ok: true, ...(await handleWebhook(req.body)) });
  } catch (error) {
    // Evolution retries failed calls; a reply we could not store is not worth a retry storm.
    console.error('[webhook] could not store an incoming message', error?.message);
    res.json({ ok: false });
  }
});
