import { Router } from 'express';
import {
  accountSchema,
  adminAppointmentSchema,
  adminAppointmentsQuerySchema,
  adminClientsQuerySchema,
  adminRescheduleSchema,
  reconfirmationSchema,
  analyticsQuerySchema,
  blockDateSchema,
  calendarQuerySchema,
  changePasswordSchema,
  clientUpdateSchema,
  dateParamSchema,
  idParamSchema,
  insightsRequestSchema,
  superKeySchema,
  timeBlockSchema,
} from '../../shared/schemas.js';
import { notFound } from '../lib/errors.js';
import { validate } from '../middleware/index.js';
import { setReconfirmation } from '../services/agenda.service.js';
import { changePassword, createAccount, deleteAccount, listAccounts } from '../services/account.service.js';
import { issueSession } from '../services/auth.service.js';
import { env } from '../config/env.js';
import {
  cancelByAdmin,
  completeAppointment,
  createAdminAppointment,
  createTimeBlock,
  getAdminTicket,
  listAppointments,
  reopenAppointment,
  rescheduleByAdmin,
  serializeForAdmin,
} from '../services/appointment.service.js';

function publicBaseUrl(req) {
  return env().appUrl || `${req.protocol}://${req.get('host')}`;
}
import { getAnalytics } from '../services/analytics.service.js';
import { addBlockedDate, getCalendar, removeBlockedDate } from '../services/calendar.service.js';
import { generateInsight, getSavedInsight } from '../services/insights.service.js';
import { getClientDetail, listClients, updateClient } from '../services/client.service.js';
import { lockSuper, purgeAppointment, purgeClient, purgeRaffle, requireSuper, superStatus, unlockSuper } from '../services/super.service.js';
import { notifyAppointment } from '../services/notification.service.js';
import { getSettingsDoc, toAdminSettings } from '../services/settings.service.js';
import { loyaltyRouter, rafflesRouter } from './loyalty.routes.js';
import { whatsappRouter } from './whatsapp.routes.js';

// Every route here is mounted behind requireAdmin.
export const adminRouter = Router();

adminRouter.get('/settings', async (_req, res) => {
  res.json({ settings: toAdminSettings(await getSettingsDoc()) });
});

adminRouter.get('/appointments', validate(adminAppointmentsQuerySchema, 'query'), async (req, res) => {
  res.json(await listAppointments(req.valid.query));
});

// POST /api/admin/appointments — manual appointment (phone, WhatsApp, walk-in).
adminRouter.post('/appointments', validate(adminAppointmentSchema), async (req, res) => {
  const appointment = await createAdminAppointment(req.valid.body, { baseUrl: publicBaseUrl(req) });
  const whatsapp = await notifyAppointment('confirmation', appointment.id, { bySalon: true });
  res.status(201).json({ appointment, whatsapp });
});

// POST /api/admin/time-blocks — reserve a time range for the salon. Release it with
// PATCH /api/admin/appointments/:id/cancel.
adminRouter.post('/time-blocks', validate(timeBlockSchema), async (req, res) => {
  res.status(201).json({ block: await createTimeBlock(req.valid.body) });
});

// GET /api/admin/appointments/:id/ticket — QR and ticket data to download it again from the panel.
adminRouter.get('/appointments/:id/ticket', validate(idParamSchema, 'params'), async (req, res) => {
  res.json({ ticket: await getAdminTicket(req.valid.params.id, { baseUrl: publicBaseUrl(req) }) });
});

adminRouter.patch('/appointments/:id/complete', validate(idParamSchema, 'params'), async (req, res) => {
  res.json({ appointment: await completeAppointment(req.valid.params.id) });
});

adminRouter.patch('/appointments/:id/cancel', validate(idParamSchema, 'params'), async (req, res) => {
  const appointment = await cancelByAdmin(req.valid.params.id);
  // Time blocks have no client: notifyAppointment ignores them.
  const whatsapp = await notifyAppointment('cancelled', appointment.id, { bySalon: true });
  res.json({ appointment, whatsapp });
});

// PATCH /api/admin/appointments/:id/reconfirmation — «Ya confirmó» (or back to «por revisar»)
// after checking her chat. The 6:00 job never overwrites what the salon set.
adminRouter.patch('/appointments/:id/reconfirmation', validate(idParamSchema, 'params'), validate(reconfirmationSchema), async (req, res) => {
  const updated = await setReconfirmation(req.valid.params.id, req.valid.body.status);
  if (!updated) throw notFound('Esa cita no existe.');
  res.json({ reconfirmation: { status: updated.reconfirmation.status, reason: updated.reconfirmation.reason, reply: updated.reconfirmation.reply || '', by: 'salon' } });
});

// PATCH /api/admin/appointments/:id/reopen — «Quitar asistencia»: back to pending after a mistaken «Asistió».
adminRouter.patch('/appointments/:id/reopen', validate(idParamSchema, 'params'), async (req, res) => {
  res.json({ appointment: await reopenAppointment(req.valid.params.id) });
});

// PATCH /api/admin/appointments/:id/reschedule — move a confirmed appointment to another free time.
adminRouter.patch('/appointments/:id/reschedule', validate(idParamSchema, 'params'), validate(adminRescheduleSchema), async (req, res) => {
  const appointment = await rescheduleByAdmin(req.valid.params.id, req.valid.body);
  const whatsapp = await notifyAppointment('rescheduled', appointment.id, { bySalon: true });
  res.json({ appointment, whatsapp });
});

adminRouter.get('/clients', validate(adminClientsQuerySchema, 'query'), async (req, res) => {
  res.json(await listClients(req.valid.query));
});

// GET /api/admin/clients/:id — the client with her appointment history and next pending appointment.
adminRouter.get('/clients/:id', validate(idParamSchema, 'params'), async (req, res) => {
  res.json(await getClientDetail(req.valid.params.id, { serialize: serializeForAdmin }));
});

adminRouter.patch('/clients/:id', validate(idParamSchema, 'params'), validate(clientUpdateSchema), async (req, res) => {
  res.json({ client: await updateClient(req.valid.params.id, req.valid.body) });
});

adminRouter.get('/calendar', validate(calendarQuerySchema, 'query'), async (req, res) => {
  res.json(await getCalendar(req.valid.query));
});

adminRouter.post('/blocked-dates', validate(blockDateSchema), async (req, res) => {
  res.status(201).json(await addBlockedDate(req.valid.body));
});

adminRouter.delete('/blocked-dates/:date', validate(dateParamSchema, 'params'), async (req, res) => {
  res.json(await removeBlockedDate(req.valid.params.date));
});

// ---------- Análisis ----------

// GET /api/admin/analytics?range=30d|90d|365d — aggregated figures only (no names or phones).
adminRouter.get('/analytics', validate(analyticsQuerySchema, 'query'), async (req, res) => {
  res.json(await getAnalytics(req.valid.query));
});

// GET /api/admin/analytics/insights?range= — the saved AI analysis of that period, if still fresh.
adminRouter.get('/analytics/insights', validate(analyticsQuerySchema, 'query'), async (req, res) => {
  res.json(await getSavedInsight(req.valid.query));
});

// POST /api/admin/analytics/insights { range, refresh? } — AI analysis by Gemini of the aggregated
// figures. Reuses the saved one for 6 hours unless `refresh`; 10 calls to Gemini per hour per account.
adminRouter.post('/analytics/insights', validate(insightsRequestSchema), async (req, res) => {
  const { range, refresh } = req.valid.body;
  res.json({ insight: await generateInsight({ range, refresh, adminId: String(req.admin.id), receivedAt: req.receivedAt }) });
});

// ---------- accounts (Cuentas) ----------

adminRouter.get('/accounts', async (req, res) => {
  res.json(await listAccounts(req.admin));
});

adminRouter.post('/accounts', validate(accountSchema), async (req, res) => {
  res.status(201).json({ account: await createAccount(req.valid.body, req.admin) });
});

adminRouter.patch('/accounts/:id/password', validate(idParamSchema, 'params'), validate(changePasswordSchema), async (req, res) => {
  const { account, doc, isSelf } = await changePassword(req.valid.params.id, req.valid.body, req.admin);
  // The session embeds a password fingerprint: renew it so you stay signed in after your own change.
  if (isSelf) await issueSession(res, doc);
  res.json({ account });
});

adminRouter.delete('/accounts/:id', validate(idParamSchema, 'params'), async (req, res) => {
  res.json(await deleteAccount(req.valid.params.id, req.admin));
});

// ---------- hidden superadmin mode ----------
// Four taps on a section title open the key prompt in the panel. Elevation lasts 15 minutes.

adminRouter.get('/super', async (req, res) => {
  res.json(await superStatus(req));
});

adminRouter.post('/super/unlock', validate(superKeySchema), async (req, res) => {
  res.json(await unlockSuper(req, res, req.valid.body));
});

adminRouter.post('/super/lock', (_req, res) => {
  res.json(lockSuper(res));
});

adminRouter.delete('/super/clients/:id', requireSuper, validate(idParamSchema, 'params'), async (req, res) => {
  res.json(await purgeClient(req.valid.params.id, req.admin));
});

adminRouter.delete('/super/appointments/:id', requireSuper, validate(idParamSchema, 'params'), async (req, res) => {
  res.json(await purgeAppointment(req.valid.params.id, req.admin));
});

adminRouter.delete('/super/raffles/:id', requireSuper, validate(idParamSchema, 'params'), async (req, res) => {
  res.json(await purgeRaffle(req.valid.params.id, req.admin));
});

// ---------- loyalty and raffles (beta) ----------

adminRouter.use('/loyalty', loyaltyRouter);
adminRouter.use('/raffles', rafflesRouter);

// ---------- WhatsApp (Evolution API) ----------

adminRouter.use('/whatsapp', whatsappRouter);
