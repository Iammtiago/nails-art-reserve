// Automatic WhatsApp messages: confirmation on booking, reminder before the appointment and
// notices when it moves or is cancelled. Every message goes through the Notification outbox:
// it is stored first, sent at once when possible, and retried by the scheduled job
// (/api/cron/whatsapp, every 10 minutes) while it is still useful.
//
// Nothing here ever breaks a booking: notifyAppointment never throws.

import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { addDays, diffDays, toMinutes } from '../../shared/time.js';
import {
  cancelledMessage,
  confirmationMessage,
  reminderMessage,
  rescheduledMessage,
  testMessage,
} from '../../shared/whatsapp-messages.js';
import { env } from '../config/env.js';
import { currentInstant } from '../lib/clock.js';
import { AppError, isDuplicateKey, notFound, unprocessable } from '../lib/errors.js';
import { EvolutionError, connectionState, instanceInfo, sendText, whatsappConfigured } from '../lib/evolution.js';
import { Appointment, Notification } from '../models/index.js';
import { businessNow, getSettingsDoc, notificationPrefs } from './settings.service.js';

export const MAX_ATTEMPTS = 4;
const LOCK_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;
// A reminder is not sent with less than this left: it would arrive too late to help.
const REMINDER_MIN_MINUTES_LEFT = 10;
// If she booked (or moved) this close to the reminder time, the confirmation already did its job.
const REMINDER_NOTICE_MARGIN = 30;
// Time budget for one scheduled run, well under the function limit (15 s).
const RUN_BUDGET_MS = 9_000;
const MAX_PER_RUN = 15;

const KIND_PREF = { confirmation: 'confirmations', reminder: 'reminders', rescheduled: 'changes', cancelled: 'changes' };

/** Is this kind of message switched on (WhatsApp configured on the server + panel switches)? */
function enabledFor(prefs, kind) {
  if (!whatsappConfigured() || !prefs.whatsappEnabled) return false;
  return kind === 'test' || Boolean(prefs[KIND_PREF[kind]]);
}

/** Minutes from the business «now» to the appointment start (negative once it started). */
function minutesUntil(appointment, now) {
  return diffDays(now.date, appointment.date) * 1440 + toMinutes(appointment.timeSlot) - now.minutes;
}

function buildText(kind, appointment, { settings, prefs, now }) {
  const common = { businessName: settings.businessName, appointment, appUrl: env().appUrl, prefs };
  switch (kind) {
    case 'confirmation':
      return confirmationMessage(common);
    case 'reminder':
      return reminderMessage({ ...common, today: now.date, minutesLeft: minutesUntil(appointment, now) });
    case 'rescheduled':
      return rescheduledMessage(common);
    case 'cancelled':
      return cancelledMessage(common);
    default:
      throw new Error(`unknown kind ${kind}`);
  }
}

/** Until when a message is worth sending. */
function expiryFor(kind, appointment, now) {
  const instant = currentInstant().getTime();
  const untilStart = Math.max(0, minutesUntil(appointment, now)) * 60_000;
  if (kind === 'reminder') return new Date(instant + untilStart);
  // Confirmations and change notices: a few hours, never past the appointment start.
  return new Date(instant + Math.min(6 * HOUR_MS, Math.max(untilStart, 30 * 60_000)));
}

/** One message per appointment event: a reminder or notice for each date and time exists once. */
function keyFor(kind, appointment) {
  const id = String(appointment._id);
  if (kind === 'confirmation') return `confirmation:${id}`;
  if (kind === 'cancelled') return `cancelled:${id}`;
  if (kind === 'rescheduled') return `rescheduled:${id}:${appointment.rescheduleCount || 0}`;
  return `reminder:${id}:${appointment.date}:${appointment.timeSlot}`;
}

/** Is the message still true for the appointment as it is now? (it may have moved or been cancelled) */
function stillValid(notification, appointment) {
  if (notification.kind === 'test') return true;
  if (!appointment) return false;
  if (notification.kind === 'cancelled') return appointment.status === APPOINTMENT_STATUS.CANCELLED;
  return (
    appointment.status === APPOINTMENT_STATUS.CONFIRMED &&
    appointment.date === notification.appointmentDate &&
    appointment.timeSlot === notification.appointmentTime
  );
}

/**
 * Takes the message for this process (so the request and the scheduled job never both send it),
 * sends it, and records the outcome.
 * @returns {Promise<'sent'|'failed'|'skipped'|'busy'>}
 */
async function deliver(notificationId) {
  const now = currentInstant();
  const claimed = await Notification.findOneAndUpdate(
    {
      _id: notificationId,
      attempts: { $lt: MAX_ATTEMPTS },
      expiresAt: { $gt: now },
      $or: [{ status: { $in: ['pending', 'failed'] } }, { status: 'sending', lockedUntil: { $lt: now } }],
    },
    { $set: { status: 'sending', lockedUntil: new Date(now.getTime() + LOCK_MS) }, $inc: { attempts: 1 } },
    { returnDocument: 'after', lean: true },
  );
  if (!claimed) return 'busy';

  if (claimed.appointmentId) {
    const appointment = await Appointment.findById(claimed.appointmentId, { status: 1, date: 1, timeSlot: 1 }).lean();
    if (!stillValid(claimed, appointment)) {
      await Notification.updateOne({ _id: claimed._id }, { $set: { status: 'skipped', lastError: 'La cita cambió antes del envío.' }, $unset: { lockedUntil: 1 } });
      return 'skipped';
    }
  }

  try {
    const { id } = await sendText(claimed.phone, claimed.text);
    await Notification.updateOne(
      { _id: claimed._id },
      { $set: { status: 'sent', sentAt: currentInstant(), providerMessageId: id || undefined, lastError: '' }, $unset: { lockedUntil: 1 } },
    );
    return 'sent';
  } catch (error) {
    const permanent = error instanceof EvolutionError && !error.retryable;
    const message = error instanceof EvolutionError || error?.status ? error.message : 'Error inesperado al enviar.';
    if (!(error instanceof EvolutionError)) console.error('[whatsapp] unexpected send error', error);
    await Notification.updateOne(
      { _id: claimed._id },
      {
        $set: { status: 'failed', lastError: String(message).slice(0, 500), ...(permanent ? { attempts: MAX_ATTEMPTS } : {}) },
        $unset: { lockedUntil: 1 },
      },
    );
    return 'failed';
  }
}

/** Stores the message (once per key). Returns its id, or null when it already existed. */
async function enqueue(kind, appointment, context) {
  try {
    const doc = await Notification.create({
      key: keyFor(kind, appointment),
      kind,
      appointmentId: appointment._id,
      appointmentDate: appointment.date,
      appointmentTime: appointment.timeSlot,
      clientName: appointment.clientName,
      phone: appointment.clientPhone,
      text: buildText(kind, appointment, context),
      expiresAt: expiryFor(kind, appointment, context.now),
    });
    return doc._id;
  } catch (error) {
    if (isDuplicateKey(error, 'key')) return null;
    throw error;
  }
}

/**
 * Sends the WhatsApp for an appointment event right away (with retries by the scheduled job).
 * Never throws: a WhatsApp problem must never undo or fail a booking.
 * @param {'confirmation'|'rescheduled'|'cancelled'} kind
 * @returns {Promise<'sent'|'queued'|'off'>} what the caller can tell the user
 */
export async function notifyAppointment(kind, appointmentId) {
  try {
    if (!whatsappConfigured()) return 'off';
    const settings = await getSettingsDoc();
    const prefs = notificationPrefs(settings);
    if (!enabledFor(prefs, kind)) return 'off';
    const appointment = await Appointment.findById(appointmentId, { qrDataUrl: 0, occupiedTicks: 0 }).lean();
    if (!appointment || appointment.kind === 'block' || !appointment.clientPhone) return 'off';
    const now = businessNow(settings);
    // Nothing to say about an appointment that already started (e.g. the panel tidying up the past).
    if (minutesUntil(appointment, now) <= 0) return 'off';
    const id = await enqueue(kind, appointment, { settings, prefs, now });
    if (!id) return 'queued';
    return (await deliver(id)) === 'sent' ? 'sent' : 'queued';
  } catch (error) {
    console.error(`[whatsapp] could not notify ${kind}`, error);
    return 'queued';
  }
}

/** Confirmed appointments starting soon that still need their reminder; queues them. */
async function queueDueReminders({ settings, prefs, now }) {
  const window = prefs.reminderMinutes;
  const dates = window + now.minutes >= 1440 ? [now.date, addDays(now.date, 1)] : [now.date];
  const candidates = await Appointment.find(
    { kind: { $ne: 'block' }, status: APPOINTMENT_STATUS.CONFIRMED, date: { $in: dates } },
    { qrDataUrl: 0, occupiedTicks: 0 },
  ).lean();
  const nowMs = currentInstant().getTime();
  let queued = 0;
  for (const appointment of candidates) {
    if (!appointment.clientPhone) continue;
    const left = minutesUntil(appointment, now);
    if (left < REMINDER_MIN_MINUTES_LEFT || left > window) continue;
    // Minutes between when she booked (or last moved it) and the start.
    const changedAt = new Date(appointment.rescheduledAt || appointment.createdAt).getTime();
    const notice = left + Math.max(0, (nowMs - changedAt) / 60_000);
    if (notice < window + REMINDER_NOTICE_MARGIN) continue;
    if (await enqueue('reminder', appointment, { settings, prefs, now })) queued += 1;
  }
  return queued;
}

/**
 * The scheduled job: queues due reminders, then sends what is pending (new reminders and
 * retries of failed messages), within a time budget. Also reports the WhatsApp connection,
 * which keeps a free Evolution host awake.
 */
export async function runWhatsAppJob() {
  const started = Date.now();
  if (!whatsappConfigured()) return { ok: true, skipped: 'not_configured' };
  const settings = await getSettingsDoc();
  const prefs = notificationPrefs(settings);
  if (!prefs.whatsappEnabled) return { ok: true, skipped: 'disabled' };

  let connection = 'unknown';
  try {
    connection = await connectionState();
  } catch (error) {
    connection = 'unreachable';
    console.error('[whatsapp] connection check failed', error?.message);
  }

  const now = businessNow(settings);
  const remindersQueued = prefs.reminders ? await queueDueReminders({ settings, prefs, now }) : 0;

  const result = { ok: true, connection, remindersQueued, sent: 0, failed: 0, skipped: 0, expired: 0 };
  // With WhatsApp down every send would only burn an attempt: keep them for the next run.
  if (connection !== 'open' && connection !== 'unknown') return result;

  const instant = currentInstant();
  const due = await Notification.find(
    {
      attempts: { $lt: MAX_ATTEMPTS },
      expiresAt: { $gt: instant },
      $or: [{ status: { $in: ['pending', 'failed'] } }, { status: 'sending', lockedUntil: { $lt: instant } }],
    },
    { _id: 1 },
  )
    .sort({ expiresAt: 1 })
    .limit(MAX_PER_RUN)
    .lean();

  for (const { _id } of due) {
    if (Date.now() - started > RUN_BUDGET_MS) break;
    const outcome = await deliver(_id);
    if (outcome in result) result[outcome] += 1;
  }
  return result;
}

// ---------- panel ----------

export function serializeNotification(n) {
  return {
    id: String(n._id),
    kind: n.kind,
    clientName: n.clientName || '',
    phone: n.phone,
    status: n.status,
    attempts: n.attempts || 0,
    lastError: n.lastError || '',
    sentAt: n.sentAt || null,
    createdAt: n.createdAt,
    text: n.text,
  };
}

/** Status, preferences, counters and the latest messages for the «WhatsApp» section. */
export async function whatsappOverview() {
  const settings = await getSettingsDoc();
  const { instance } = env().evolution;
  const configured = whatsappConfigured();
  const connection = { state: configured ? 'unknown' : 'not_configured', number: null, profileName: null };
  if (configured) {
    try {
      connection.state = await connectionState();
      if (connection.state === 'open') {
        Object.assign(connection, await instanceInfo().catch(() => ({})));
      }
    } catch (error) {
      connection.state = 'unknown';
      connection.error = error?.message || 'No se pudo consultar Evolution API.';
    }
  }
  const since = new Date(currentInstant().getTime() - 24 * HOUR_MS);
  const [recent, sent24h, failed24h, pending] = await Promise.all([
    Notification.find({}).sort({ createdAt: -1 }).limit(30).lean(),
    Notification.countDocuments({ status: 'sent', sentAt: { $gte: since } }),
    Notification.countDocuments({ status: 'failed', updatedAt: { $gte: since } }),
    Notification.countDocuments({ status: { $in: ['pending', 'sending'] }, expiresAt: { $gt: currentInstant() } }),
  ]);
  return {
    configured,
    instance,
    connection,
    prefs: notificationPrefs(settings),
    stats: { sent24h, failed24h, pending },
    recent: recent.map(serializeNotification),
  };
}

/** Test message from the panel, sent at once (no retries). */
export async function sendTestMessage(phone) {
  if (!whatsappConfigured()) {
    throw new AppError(503, 'WhatsApp todavía no está conectado al servidor.', { code: 'WHATSAPP_NOT_CONFIGURED' });
  }
  const settings = await getSettingsDoc();
  const doc = await Notification.create({
    key: `test:${phone}:${currentInstant().getTime()}`,
    kind: 'test',
    clientName: 'Mensaje de prueba',
    phone,
    text: testMessage({ businessName: settings.businessName }),
    attempts: MAX_ATTEMPTS - 1,
    expiresAt: new Date(currentInstant().getTime() + 10 * 60_000),
  });
  await deliver(doc._id);
  const result = await Notification.findById(doc._id).lean();
  if (result.status !== 'sent') {
    const noWhatsApp = /no tiene WhatsApp/.test(result.lastError);
    throw new AppError(noWhatsApp ? 422 : 502, noWhatsApp ? 'Ese número no tiene WhatsApp.' : `No se pudo enviar: ${result.lastError}`, {
      code: noWhatsApp ? 'NO_WHATSAPP' : 'WHATSAPP_SEND_FAILED',
    });
  }
  return serializeNotification(result);
}

/** «Reintentar» from the panel: one more chance for a failed message that is still useful. */
export async function retryNotification(id) {
  const existing = await Notification.findById(id).lean();
  if (!existing) throw notFound('Ese mensaje no existe.');
  if (existing.status !== 'failed') throw unprocessable('Solo se reintentan los mensajes que fallaron.', 'NOT_FAILED');
  if (existing.expiresAt <= currentInstant()) throw unprocessable('Ese mensaje ya no tiene sentido enviarlo (la cita ya pasó).', 'EXPIRED');
  await Notification.updateOne({ _id: id }, { $set: { attempts: Math.min(existing.attempts, MAX_ATTEMPTS - 1) } });
  await deliver(id);
  return serializeNotification(await Notification.findById(id).lean());
}
