import { Router } from 'express';
import { whatsappCanonical } from '../../shared/phone.js';
import {
  availabilityQuerySchema,
  cancelByClientSchema,
  createAppointmentSchema,
  daysQuerySchema,
  idParamSchema,
  phoneParamSchema,
  rescheduleByClientSchema,
  verifySchema,
} from '../../shared/schemas.js';
import { env } from '../config/env.js';
import { requireAdmin, validate } from '../middleware/index.js';
import { cancelByClient, createAppointment, listActiveByPhone, rescheduleByClient, verifyCode } from '../services/appointment.service.js';
import { getAvailability, getBookableDays } from '../services/availability.service.js';
import { notifyAppointment } from '../services/notification.service.js';
import { rateLimit, successLimit } from '../services/rate-limit.service.js';

export const appointmentsRouter = Router();

const TEN_MINUTES = 10 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

// Per phone too, next to the per-IP limits: nobody can aim bookings (and their WhatsApp
// messages) at one number from many addresses. Far above what a real client ever needs. Only
// operations that succeeded count, so failed attempts with someone's number never lock her out.
// Keyed by WhatsApp account, so typing the number another way does not start a new count.
const PHONE_LIMIT = 6;
const byPhone = (field) => (req) => whatsappCanonical(req.valid.body[field]);
const bookPhone = successLimit({ bucket: 'book-phone', limit: PHONE_LIMIT, windowMs: ONE_HOUR, message: 'Demasiadas reservas seguidas con este número.', key: byPhone('clientPhone') });
const cancelPhone = successLimit({ bucket: 'cancel-phone', limit: PHONE_LIMIT, windowMs: ONE_HOUR, message: 'Demasiados intentos con este número.', key: byPhone('phone') });
const reschedulePhone = successLimit({ bucket: 'reschedule-phone', limit: PHONE_LIMIT, windowMs: ONE_HOUR, message: 'Demasiados intentos con este número.', key: byPhone('phone') });

function publicBaseUrl(req) {
  return env().appUrl || `${req.protocol}://${req.get('host')}`;
}

// GET /api/appointments/days?service=manicura — status of each date in the booking window.
appointmentsRouter.get('/days', validate(daysQuerySchema, 'query'), async (req, res) => {
  res.json(await getBookableDays({ serviceKey: req.valid.query.service, excludeId: req.valid.query.exclude || null }));
});

// GET /api/appointments/availability?date=YYYY-MM-DD&service=manicura
appointmentsRouter.get('/availability', validate(availabilityQuerySchema, 'query'), async (req, res) => {
  const { date, service, exclude } = req.valid.query;
  res.json(await getAvailability({ date, serviceKey: service, excludeId: exclude || null }));
});

// GET /api/appointments/by-phone/:phone — active appointments the client can still cancel.
appointmentsRouter.get(
  '/by-phone/:phone',
  rateLimit({ bucket: 'by-phone', limit: 30, windowMs: TEN_MINUTES, message: 'Demasiadas búsquedas.' }),
  validate(phoneParamSchema, 'params'),
  async (req, res) => {
    res.json({ appointments: await listActiveByPhone(req.valid.params.phone) });
  },
);

// POST /api/appointments — book. 409 when the slot was taken meanwhile.
appointmentsRouter.post(
  '/',
  rateLimit({ bucket: 'book', limit: 12, windowMs: ONE_HOUR, message: 'Demasiadas reservas seguidas.' }),
  validate(createAppointmentSchema),
  bookPhone.check,
  async (req, res) => {
    const appointment = await createAppointment(req.valid.body, { baseUrl: publicBaseUrl(req) });
    // WhatsApp confirmation; 'sent' | 'queued' | 'off'. Never fails the booking.
    const whatsapp = await notifyAppointment('confirmation', appointment.id);
    res.status(201).json({ appointment, whatsapp });
  },
);

// PATCH /api/appointments/:id/cancel — client cancellation; the phone must match the booking.
appointmentsRouter.patch(
  '/:id/cancel',
  rateLimit({ bucket: 'cancel', limit: 15, windowMs: TEN_MINUTES, message: 'Demasiados intentos.' }),
  validate(idParamSchema, 'params'),
  validate(cancelByClientSchema),
  cancelPhone.check,
  async (req, res) => {
    const appointment = await cancelByClient(req.valid.params.id, req.valid.body.phone);
    const whatsapp = await notifyAppointment('cancelled', appointment.id);
    res.json({ appointment, whatsapp });
  },
);

// PATCH /api/appointments/:id/reschedule — the client moves her own appointment (phone must match).
// Same _id, code and QR; only the date and time change.
appointmentsRouter.patch(
  '/:id/reschedule',
  rateLimit({ bucket: 'reschedule', limit: 15, windowMs: TEN_MINUTES, message: 'Demasiados intentos.' }),
  validate(idParamSchema, 'params'),
  validate(rescheduleByClientSchema),
  reschedulePhone.check,
  async (req, res) => {
    const appointment = await rescheduleByClient(req.valid.params.id, req.valid.body);
    const whatsapp = await notifyAppointment('rescheduled', appointment.id);
    res.json({ appointment, whatsapp });
  },
);

// POST /api/appointments/verify — admin scanner: look up a code, optionally mark attendance.
appointmentsRouter.post('/verify', requireAdmin, validate(verifySchema), async (req, res) => {
  const { code, markAttended } = req.valid.body;
  res.json(await verifyCode(code, { markAttended }));
});
