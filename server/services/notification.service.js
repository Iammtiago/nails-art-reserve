// Automatic WhatsApp messages: confirmation on booking, reminder before the appointment and
// notices when it moves or is cancelled. Every message goes through the Notification outbox:
// it is stored first, sent at once when possible, and retried by the scheduled job
// (/api/cron/whatsapp, every 10 minutes) while it is still useful.
//
// Nothing here ever breaks a booking: notifyAppointment never throws.
//
// A message is never sent twice by itself: when a send times out, or a run dies in the middle of
// one, nobody knows whether WhatsApp got it. Those stay «failed» with «No sabemos si llegó…» and
// only go out again with «Reintentar» in the panel.

import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { whatsappSpellings } from '../../shared/phone.js';
import { addDays, diffDays, toMinutes } from '../../shared/time.js';
import { REMINDER_MIN_MINUTES_LEFT, TEMPLATE_MAX_CHARS, reminderLead, renderMessage, testMessage } from '../../shared/whatsapp-messages.js';
import { env } from '../config/env.js';
import { currentInstant } from '../lib/clock.js';
import { AppError, isDuplicateKey, notFound, unprocessable } from '../lib/errors.js';
import { verificationUrl } from '../lib/qr.js';
import { renderTicketPng } from '../lib/ticket-image.js';
import { EvolutionError, connectionState, instanceInfo, sendImage, sendText, whatsappConfigured } from '../lib/evolution.js';
import { Appointment, Notification } from '../models/index.js';
import { businessNow, getSettingsDoc, notificationPrefs } from './settings.service.js';

export const MAX_ATTEMPTS = 4;
const LOCK_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;
const SEND_TIMEOUT_MS = 8_000;
// The scheduled run ends this long after its request arrived, 2 s before the function limit
// (maxDuration 15 s in vercel.json). A send only starts with enough time left, and its timeout
// is cut so the send and its DB write fit before the deadline.
const RUN_DEADLINE_MS = 13_000;
// The shortest wait a scheduled send gets: a slow but healthy host answers within it. With less
// time left the message waits for the next run (nothing has left the server yet) instead of
// going out with a timeout so short that it ends as «No sabemos si llegó».
const MIN_SEND_TIMEOUT_MS = 4_000;
const SEND_MARGIN_MS = 1_500;
const MIN_TIME_TO_SEND_MS = MIN_SEND_TIMEOUT_MS + SEND_MARGIN_MS;
// What deliver keeps free before the deadline for its DB write after the send.
const DEADLINE_MARGIN_MS = 1_000;
// Inside a booking, cancel or reschedule request: a quick look at the connection, then the send.
// A sleeping or unlinked WhatsApp waits in the outbox for the scheduled job, so the client never
// waits long; a linked one gets enough time that normal latency never ends as «No sabemos si llegó».
const INLINE_PROBE_TIMEOUT_MS = 1_500;
const INLINE_SEND_TIMEOUT_MS = 7_000;
const MAX_PER_RUN = 15;
// Appointment notices one number may get in 24 h: the public routes can never be used to flood a
// phone from the salon's WhatsApp (that gets the number banned). Once a number reaches it, its
// reminders stop too.
const MAX_NOTICES_PER_PHONE_PER_DAY = 6;
const NOTICE_KINDS = ['confirmation', 'rescheduled', 'cancelled'];

const UNCERTAIN_ERROR = 'No sabemos si llegó (WhatsApp tardó en responder). Revisa el chat antes de reintentar.';
const INTERRUPTED_ERROR = 'No sabemos si llegó (el envío se cortó a la mitad). Revisa el chat antes de reintentar.';
const CAPPED_ERROR = `No se envió: este número ya recibió ${MAX_NOTICES_PER_PHONE_PER_DAY} avisos en 24 horas (límite contra abusos).`;
const REMINDER_WITHHELD_ERROR = 'No se envió: tampoco se le envió la confirmación de esta cita (límite contra abusos).';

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

/** Minutes since she booked the appointment or last moved it. */
function minutesSinceChange(appointment) {
  const changedAt = new Date(appointment.rescheduledAt || appointment.createdAt).getTime();
  if (Number.isNaN(changedAt)) return 0;
  // Whole minutes on both ends, like businessNow: with minutesUntil the notice adds up to
  // start - changedAt whatever the seconds of the check, so the confirmation's promise and the
  // job's decision always agree.
  return Math.max(0, Math.floor(currentInstant().getTime() / 60_000) - Math.floor(changedAt / 60_000));
}

function buildText(kind, appointment, { settings, prefs, now }) {
  // Karen's template when she wrote one, otherwise the original text. With the timing, confirmation
  // and change notices promise the reminder only if it will go out.
  return renderMessage(kind, {
    businessName: settings.businessName,
    appointment,
    appUrl: env().appUrl,
    prefs,
    today: now.date,
    minutesLeft: minutesUntil(appointment, now),
    minutesSinceBooked: minutesSinceChange(appointment),
  });
}

// The confirmation and the reschedule notice carry her ticket: the same «Comprobante de cita»
// image as «Descargar ticket» (logo, QR, code, name, service, date and time). If it cannot be
// drawn, the plain QR goes instead, as before 2026-12-11.
const TICKET_KINDS = new Set(['confirmation', 'rescheduled']);
const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;

/** The ticket image to attach, or null (switched off, no QR, or a text too long for a caption). */
async function ticketImageFor(kind, appointment, prefs, text, settings) {
  if (!TICKET_KINDS.has(kind) || !prefs.ticketImage || text.length > TEMPLATE_MAX_CHARS) return null;
  const qr = PNG_DATA_URL.exec(appointment?.qrDataUrl || '');
  if (!qr) return null;
  const { appUrl } = env();
  const ticket = await renderTicketPng({
    appointment,
    settings,
    qrText: appUrl ? verificationUrl(appUrl, appointment.bookingCode) : '',
    qrDataUrl: appointment.qrDataUrl,
  });
  const base64 = ticket ? ticket.toString('base64') : qr[1];
  return { base64, mimetype: 'image/png', fileName: `ticket-${appointment.bookingCode}.png` };
}

/** Until when a message is worth sending. */
function expiryFor(kind, appointment, now) {
  const instant = currentInstant().getTime();
  const left = minutesUntil(appointment, now);
  // A reminder with less than REMINDER_MIN_MINUTES_LEFT to go would arrive too late to help. It is
  // sendable through the last whole minute with that much left (deliver checks the exact rule).
  if (kind === 'reminder') return new Date(instant + Math.max(0, left - REMINDER_MIN_MINUTES_LEFT + 1) * 60_000);
  // Confirmations and change notices: until the appointment starts. One that goes out a day late
  // still tells her the right day and time (until 2026-12-10 they lasted 6 hours, and a Thursday
  // confirmation for a Friday appointment died unsent while nothing ran the job).
  return new Date(instant + Math.max(0, left) * 60_000);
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
 * A reschedule notice describes one move (its key carries the move count): it is rebuilt from
 * the appointment only while that move is still the latest, otherwise «Antes:» would be wrong.
 */
function rebuildable(notification, appointment) {
  return notification.kind !== 'rescheduled' || notification.key === keyFor('rescheduled', appointment);
}

/** Gives a claimed message back untouched (nothing was sent): the attempt does not count. */
async function handBack(claimed) {
  try {
    await Notification.updateOne(
      { _id: claimed._id, status: 'sending' },
      { $set: { status: claimed.attempts > 1 ? 'failed' : 'pending' }, $inc: { attempts: -1 }, $unset: { lockedUntil: 1 } },
    );
  } catch (error) {
    console.error('[whatsapp] could not hand a message back', error);
  }
}

async function skip(notification, reason) {
  await Notification.updateOne({ _id: notification._id }, { $set: { status: 'skipped', lastError: reason }, $unset: { lockedUntil: 1 } });
  return 'skipped';
}

/**
 * Takes the message for this process (so the request and the scheduled job never both send it),
 * rebuilds it from the appointment as it is now (time left, «Hoy/Mañana», a corrected phone or
 * name), sends it, and records the outcome.
 * @param {{ timeoutMs?: number, deadline?: number, settings?: object, manual?: boolean }} [options]
 *   timeoutMs: longest wait for Evolution; deadline: instant (ms) by which the send must be over;
 *   manual: «Reintentar» from the panel, the only way an uncertain message goes out again.
 * @returns {Promise<'sent'|'failed'|'gave_up'|'uncertain'|'skipped'|'busy'|'later'>}
 *   failed: the job tries it again; gave_up: not again by itself (no WhatsApp, or out of
 *   attempts); uncertain: it may have arrived («Reintentar» only); later: too little time
 *   before the deadline, handed back untouched for the next run.
 */
async function deliver(notificationId, { timeoutMs = SEND_TIMEOUT_MS, deadline, settings: knownSettings, manual = false } = {}) {
  const instant = currentInstant();
  // A «sending» row is never taken again (see settleInterrupted), and an uncertain one only by hand.
  const claimed = await Notification.findOneAndUpdate(
    {
      _id: notificationId,
      attempts: { $lt: MAX_ATTEMPTS },
      expiresAt: { $gt: instant },
      status: { $in: ['pending', 'failed'] },
      ...(manual ? {} : { uncertain: { $ne: true } }),
    },
    { $set: { status: 'sending', lockedUntil: new Date(instant.getTime() + LOCK_MS), uncertain: false }, $inc: { attempts: 1 } },
    { returnDocument: 'after', lean: true },
  );
  if (!claimed) return 'busy';

  let { phone, text } = claimed;
  let image = null;
  // Up to sendText nothing has left this server: if anything here fails (a DB blip), the message
  // is handed back as it was, so the job sends it later instead of leaving it «sending» (which
  // would end as «No sabemos si llegó» and never go out).
  try {
    if (claimed.appointmentId) {
      const appointment = await Appointment.findById(claimed.appointmentId, { occupiedTicks: 0 }).lean();
      if (!stillValid(claimed, appointment)) return await skip(claimed, 'La cita cambió antes del envío.');
      const settings = knownSettings || (await getSettingsDoc());
      const prefs = notificationPrefs(settings);
      const now = businessNow(settings);
      if (claimed.kind === 'reminder' && minutesUntil(appointment, now) < REMINDER_MIN_MINUTES_LEFT) {
        return await skip(claimed, 'Ya era muy tarde para el recordatorio: la cita empezaba en minutos.');
      }
      if (claimed.kind !== 'reminder' && minutesUntil(appointment, now) <= 0) {
        return await skip(claimed, 'La cita ya había empezado: el aviso ya no servía.');
      }
      if (rebuildable(claimed, appointment)) text = buildText(claimed.kind, appointment, { settings, prefs, now });
      // The panel may have corrected her number: never send it to the old one.
      phone = appointment.clientPhone || phone;
      const clientName = appointment.clientName || claimed.clientName;
      image = await ticketImageFor(claimed.kind, appointment, prefs, text, settings);
      const withImage = Boolean(image);
      if (text !== claimed.text || phone !== claimed.phone || clientName !== claimed.clientName || withImage !== Boolean(claimed.withImage)) {
        // The panel shows what was really sent, and to whom.
        await Notification.updateOne({ _id: claimed._id }, { $set: { text, phone, clientName, withImage } });
      }
    }
  } catch (error) {
    console.error('[whatsapp] could not prepare the message; it waits for the next run', error);
    await handBack(claimed);
    return 'failed';
  }

  let wait = timeoutMs;
  if (deadline !== undefined) {
    wait = Math.min(wait, deadline - currentInstant().getTime() - DEADLINE_MARGIN_MS);
    if (wait < MIN_SEND_TIMEOUT_MS) {
      // Nothing has left this server: hand it back as it was for the next run, instead of a send
      // too short to wait for the answer.
      await handBack(claimed);
      return 'later';
    }
  }

  let providerId = null;
  try {
    ({ id: providerId } = image
      ? await sendImage(phone, { ...image, caption: text }, { timeoutMs: wait })
      : await sendText(phone, text, { timeoutMs: wait }));
  } catch (error) {
    // Timed out after it left: it may have arrived. Never resent by itself, only with «Reintentar»
    // (the uncertain flag keeps the job away; attempts stays the real count of sends).
    const uncertain = error instanceof EvolutionError && error.ambiguous;
    const permanent = !uncertain && error instanceof EvolutionError && !error.retryable;
    const message = uncertain ? UNCERTAIN_ERROR : error instanceof EvolutionError || error?.status ? error.message : 'Error inesperado al enviar.';
    if (!(error instanceof EvolutionError)) console.error('[whatsapp] unexpected send error', error);
    await Notification.updateOne(
      { _id: claimed._id },
      {
        $set: { status: 'failed', lastError: String(message).slice(0, 500), uncertain, ...(permanent ? { attempts: MAX_ATTEMPTS } : {}) },
        $unset: { lockedUntil: 1 },
      },
    );
    if (uncertain) return 'uncertain';
    return permanent || claimed.attempts >= MAX_ATTEMPTS ? 'gave_up' : 'failed';
  }

  // Recorded apart from the send: if this write fails the row stays «sending» and later becomes
  // «No sabemos si llegó»; it is never sent again by itself.
  try {
    await Notification.updateOne(
      { _id: claimed._id },
      { $set: { status: 'sent', sentAt: currentInstant(), providerMessageId: providerId || undefined, lastError: '', uncertain: false }, $unset: { lockedUntil: 1 } },
    );
  } catch (error) {
    console.error('[whatsapp] sent, but could not record it', error);
  }
  return 'sent';
}

/** deliver for other jobs (the 6:00 agenda): same claim, send and record. */
export { deliver as deliverNotification, minutesSinceChange, minutesUntil, reminderLeadFor };

/**
 * A run killed in the middle of a send (function time limit) leaves its message «sending» with an
 * expired lock. It may have gone out, so it is never resent by itself: «Reintentar» only.
 */
async function settleInterrupted(instant) {
  await Notification.updateMany(
    { status: 'sending', lockedUntil: { $lt: instant } },
    { $set: { status: 'failed', lastError: INTERRUPTED_ERROR, uncertain: true }, $unset: { lockedUntil: 1 } },
  );
}

/**
 * Has this number already had its share of appointment notices today? Withheld ones (skipped)
 * and the salon's own (from the panel) do not count. `includingOwn`: the caller's own notice is
 * already stored and counted.
 */
async function tooManyNotices(phone, { includingOwn = false } = {}) {
  const since = new Date(currentInstant().getTime() - 24 * HOUR_MS);
  const count = await Notification.countDocuments({
    // However the number was typed: one WhatsApp account, one cap.
    phone: { $in: whatsappSpellings(phone) },
    kind: { $in: NOTICE_KINDS },
    status: { $ne: 'skipped' },
    bySalon: { $ne: true },
    createdAt: { $gte: since },
  });
  return includingOwn ? count > MAX_NOTICES_PER_PHONE_PER_DAY : count >= MAX_NOTICES_PER_PHONE_PER_DAY;
}

/**
 * Stores the message (once per key). Returns its id, or null when it already existed.
 * `withheld`: stored as skipped with that reason, so the panel shows it was not sent.
 * `bySalon`: sent because the salon acted from the panel (not counted toward the cap).
 */
async function enqueue(kind, appointment, context, { withheld, bySalon } = {}) {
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
      ...(withheld ? { status: 'skipped', lastError: withheld } : {}),
      ...(bySalon ? { bySalon: true } : {}),
    });
    return doc._id;
  } catch (error) {
    if (isDuplicateKey(error, 'key')) return null;
    throw error;
  }
}

/** A notice the per-number cap stops: logged in the panel as not sent. */
async function withholdCapped(kind, appointment, context) {
  if (await enqueue(kind, appointment, context, { withheld: CAPPED_ERROR })) {
    console.warn(`[whatsapp] ${kind} not sent: too many notices to one number in 24 h`);
  }
}

/**
 * Sends the WhatsApp for an appointment event right away (with retries by the scheduled job).
 * Never throws: a WhatsApp problem must never undo or fail a booking.
 * @param {'confirmation'|'rescheduled'|'cancelled'} kind
 * @param {string} appointmentId
 * @param {{ bySalon?: boolean }} [options] bySalon: the salon acted from the panel (behind the
 *   login, so the per-number cap does not apply and its notices do not count toward it)
 * @returns {Promise<'sent'|'queued'|'unknown'|'off'>} what the caller can tell the user:
 *   queued: the job sends it soon; unknown (salon only): it may or may not have arrived, check
 *   the chat; off: nothing will go out
 */
export async function notifyAppointment(kind, appointmentId, { bySalon = false } = {}) {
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
    const context = { settings, prefs, now };
    if (!bySalon && (await tooManyNotices(appointment.clientPhone))) {
      await withholdCapped(kind, appointment, context);
      return 'off';
    }
    const id = await enqueue(kind, appointment, context, { bySalon });
    if (!id) return 'queued';
    // Counted again once stored: requests at the same moment all pass the check above, and only
    // those still within the cap with themselves counted may go out.
    if (!bySalon && (await tooManyNotices(appointment.clientPhone, { includingOwn: true }))) {
      console.warn(`[whatsapp] ${kind} not sent: too many notices to one number in 24 h`);
      await Notification.updateOne({ _id: id, status: 'pending' }, { $set: { status: 'skipped', lastError: CAPPED_ERROR } });
      return 'off';
    }
    // A quick look first: a sleeping or unlinked WhatsApp must not hold the request. The message
    // waits in the outbox and the scheduled job sends it.
    let state;
    try {
      state = await connectionState({ timeoutMs: INLINE_PROBE_TIMEOUT_MS });
    } catch {
      state = 'unreachable';
    }
    if (state !== 'open') return 'queued';
    const outcome = await deliver(id, { timeoutMs: INLINE_SEND_TIMEOUT_MS, settings });
    if (outcome === 'sent') return 'sent';
    // Only a message the job will still send is «on its way».
    if (outcome === 'failed' || outcome === 'busy') return 'queued';
    if (outcome === 'uncertain' && bySalon) return 'unknown';
    return 'off';
  } catch (error) {
    console.error(`[whatsapp] could not notify ${kind}`, error);
    return 'queued';
  }
}

/** Was the notice for the appointment's current time stopped by the per-number cap? */
async function noticeWithheld(appointment) {
  const key = appointment.rescheduleCount ? keyFor('rescheduled', appointment) : keyFor('confirmation', appointment);
  return Boolean(await Notification.exists({ key, status: 'skipped', lastError: CAPPED_ERROR }));
}

/** Confirmed appointments starting soon that still need their reminder; queues them. */
/** Is the confirmation (or the notice of her last move) for this date and time still waiting to go out? */
function noticeWaiting(appointment) {
  return Notification.exists({
    appointmentId: appointment._id,
    kind: { $in: ['confirmation', 'rescheduled'] },
    status: { $in: ['pending', 'failed'] },
    appointmentDate: appointment.date,
    appointmentTime: appointment.timeSlot,
  });
}

/** The confirmation (or the notice of her last move) for this date and time that reached her, if any. */
function sentNotice(appointment) {
  return Notification.findOne(
    {
      appointmentId: appointment._id,
      kind: { $in: ['confirmation', 'rescheduled'] },
      status: 'sent',
      appointmentDate: appointment.date,
      appointmentTime: appointment.timeSlot,
    },
    { sentAt: 1 },
  )
    .sort({ sentAt: -1 })
    .lean();
}

/** Minutes from when the notice went out to the appointment start (null when unknown). */
function noticeAhead(notice, appointment, now) {
  const at = new Date(notice?.sentAt).getTime();
  if (!notice || Number.isNaN(at)) return null;
  const since = Math.max(0, Math.floor(currentInstant().getTime() / 60_000) - Math.floor(at / 60_000));
  return minutesUntil(appointment, now) + since;
}

/**
 * Did her confirmation (or change notice) reach her before the appointment day, i.e. that night?
 * One that went out late, on the day itself (after an outage), does not replace the day's reminder.
 */
async function toldWhenBooked(appointment, now) {
  const ahead = noticeAhead(await sentNotice(appointment), appointment, now);
  return ahead !== null && ahead > toMinutes(appointment.timeSlot);
}

/** Did her confirmation (or change notice) go out today (business day)? */
async function toldToday(appointment, now) {
  const notice = await sentNotice(appointment);
  const ahead = noticeAhead(notice, appointment, now);
  if (ahead === null) return false;
  // Minutes since it went out, compared with minutes since today's midnight.
  return ahead - minutesUntil(appointment, now) <= now.minutes;
}

/**
 * Minutes before the start her reminder is due, or null (reminderLead). Booked the evening before,
 * after the reminder hour: none on the day if her confirmation reached her that night, else the
 * usual one a little before (Tiago, 2026-12-11).
 */
async function reminderLeadFor(appointment, prefs, now) {
  const timing = {
    minutesLeft: minutesUntil(appointment, now),
    minutesSinceBooked: minutesSinceChange(appointment),
    timeSlot: appointment.timeSlot,
    prefs,
  };
  const lead = reminderLead({ ...timing, toldAtBooking: true });
  if (lead !== null) return lead;
  const fallback = reminderLead(timing);
  if (fallback === null) return null;
  return (await toldWhenBooked(appointment, now)) ? null : fallback;
}

/**
 * `onlyDate` + `anyTime`: «Enviar los de mañana» from the panel. Only that day's appointments, each
 * with the evening rule whatever the mode, and without waiting for its hour: Karen decided to send
 * them now. `dryRun`: only counts the reminders it would queue.
 */
async function queueDueReminders({ settings, prefs, now, onlyDate = null, anyTime = false, dryRun = false }) {
  // The evening mode reminds up to ~32 h ahead (the evening before a late appointment).
  const dates = onlyDate ? [onlyDate] : [now.date, addDays(now.date, 1), addDays(now.date, 2)];
  const leadPrefs = anyTime ? { ...prefs, reminderMode: 'eveningBefore' } : prefs;
  const candidates = await Appointment.find(
    { kind: { $ne: 'block' }, status: APPOINTMENT_STATUS.CONFIRMED, date: { $in: dates } },
    { qrDataUrl: 0, occupiedTicks: 0 },
  ).lean();
  let queued = 0;
  for (const appointment of candidates) {
    if (!appointment.clientPhone) continue;
    const left = minutesUntil(appointment, now);
    // Same rule the confirmation used to promise it (too late, or booked too close to the start).
    const lead = await reminderLeadFor(appointment, leadPrefs, now);
    if (lead === null || (!anyTime && left > lead)) continue;
    // Sent ahead of its hour: not while her confirmation (or change notice) still waits. That notice
    // goes out in the same batch and is her reminder; the job keeps the usual one (and its promise).
    if (anyTime && (await noticeWaiting(appointment))) continue;
    // Her confirmation already went out today (e.g. this same button a moment ago) and promised a
    // reminder later: the job keeps that one. A second tap never sends another now.
    if (anyTime && (await toldToday(appointment, now))) {
      const usual = await reminderLeadFor(appointment, prefs, now);
      if (usual !== null && left > usual) continue;
    }
    if (dryRun) {
      if (await Notification.exists({ key: keyFor('reminder', appointment) })) continue;
      if ((await noticeWithheld(appointment)) || (await tooManyNotices(appointment.clientPhone))) continue;
      queued += 1;
      continue;
    }
    // Her confirmation (or the notice of her last move) was withheld by the cap: e.g. a burst of
    // bookings aimed at one number. Its reminder is withheld too, or the flood would only be late.
    if (await noticeWithheld(appointment)) {
      await enqueue('reminder', appointment, { settings, prefs, now }, { withheld: REMINDER_WITHHELD_ERROR });
      continue;
    }
    // A number that already got its share of notices (e.g. book/cancel loops) gets no reminders either.
    if (await tooManyNotices(appointment.clientPhone)) {
      await withholdCapped('reminder', appointment, { settings, prefs, now });
      continue;
    }
    if (await enqueue('reminder', appointment, { settings, prefs, now })) queued += 1;
  }
  return queued;
}

/**
 * The scheduled job: queues due reminders, then sends what is pending (new reminders and
 * retries of failed messages) before a deadline counted from when the request arrived, so the
 * function always ends before its time limit. Also reports the WhatsApp connection.
 * @param {{ startedAt?: number }} [options] instant (ms) when the request arrived
 */
export async function runWhatsAppJob({ startedAt = currentInstant().getTime() } = {}) {
  const deadline = startedAt + RUN_DEADLINE_MS;
  const remaining = () => deadline - currentInstant().getTime();
  if (!whatsappConfigured()) return { ok: true, skipped: 'not_configured' };
  const settings = await getSettingsDoc();
  const prefs = notificationPrefs(settings);
  if (!prefs.whatsappEnabled) return { ok: true, skipped: 'disabled' };

  let connection = 'unknown';
  try {
    connection = await connectionState({ timeoutMs: Math.max(500, Math.min(6_000, remaining() - 1_000)) });
  } catch (error) {
    connection = 'unreachable';
    console.error('[whatsapp] connection check failed', error?.message);
  }

  const now = businessNow(settings);
  const remindersQueued = prefs.reminders ? await queueDueReminders({ settings, prefs, now }) : 0;

  const instant = currentInstant();
  await settleInterrupted(instant);

  const result = { ok: true, connection, remindersQueued, sent: 0, failed: 0, skipped: 0, expired: 0 };
  // With WhatsApp down every send would only burn an attempt: keep them for the next run.
  if (connection !== 'open' && connection !== 'unknown') return result;
  Object.assign(result, await drainOutbox({ deadline, settings, instant }));
  return result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends what is due before `deadline`: notices first, then reminders, in expiry order.
 * `gapMs`: pause between sends (the panel's «Enviar todos» does not fire a burst from the
 * business number, which WhatsApp may punish).
 */
async function drainOutbox({ deadline, settings, instant = currentInstant(), limit = MAX_PER_RUN, gapMs = 0, match = {} }) {
  const remaining = () => deadline - currentInstant().getTime();
  const counts = { sent: 0, failed: 0, skipped: 0 };
  const due = await Notification.find({ ...sendableQuery(settings), ...match, expiresAt: { $gt: instant } }, { _id: 1, kind: 1 })
    .sort({ expiresAt: 1 })
    .limit(limit)
    .lean();
  // Notices before reminders, so after an outage her confirmation never arrives after the
  // reminder (the sort is stable: expiry order holds inside each group).
  due.sort((a, b) => (a.kind === 'reminder') - (b.kind === 'reminder'));

  let first = true;
  for (const { _id } of due) {
    if (!first && gapMs) {
      if (remaining() < gapMs + MIN_TIME_TO_SEND_MS) break;
      await sleep(gapMs);
    }
    first = false;
    const left = remaining();
    // Too little time to send and record it before the function limit: the next run takes it.
    if (left < MIN_TIME_TO_SEND_MS) break;
    let outcome;
    try {
      outcome = await deliver(_id, { timeoutMs: Math.min(SEND_TIMEOUT_MS, left - SEND_MARGIN_MS), deadline, settings });
    } catch (error) {
      // One bad message never ends the run for the rest.
      console.error('[whatsapp] could not deliver a message', error);
      outcome = 'failed';
    }
    if (outcome === 'later') break;
    const counter = outcome === 'uncertain' || outcome === 'gave_up' ? 'failed' : outcome;
    if (counter in counts) counts[counter] += 1;
  }
  return counts;
}

// ---------- «Enviar todos los pendientes» ----------

// What may still go out by itself or with «Enviar todos»: never an uncertain one (only «Reintentar»,
// after checking the chat), never one out of attempts, never a test.
const SENDABLE = {
  status: { $in: ['pending', 'failed'] },
  uncertain: { $ne: true },
  attempts: { $lt: MAX_ATTEMPTS },
  kind: { $ne: 'test' },
};
// Switch in «Mensajes automáticos» for each kind.
const KIND_SWITCH = { confirmation: 'confirmations', reminder: 'reminders', rescheduled: 'changes', cancelled: 'changes' };

/** SENDABLE minus the kinds Karen switched off after they were queued: those never go out. */
function sendableQuery(settings) {
  const prefs = notificationPrefs(settings);
  const on = Object.keys(KIND_SWITCH).filter((kind) => prefs[KIND_SWITCH[kind]] !== false);
  return { ...SENDABLE, kind: { $in: on } };
}
// Expired messages younger than this are looked at again: their appointment may still be ahead.
const REVIVE_WINDOW_MS = 14 * 24 * HOUR_MS;
const SEND_GAP_MS = 1_500;

/**
 * Messages that can go out now: those still in time, plus «revivable» ones, expired under the old
 * 6-hour rule (or while nothing ran the job) whose appointment is still ahead and unchanged.
 * @returns {Promise<{ live: object[], revivable: object[] }>} revivable rows carry their appointment
 */
async function sendableMessages(settings) {
  const instant = currentInstant();
  const fields = { _id: 1, kind: 1, key: 1, appointmentId: 1, appointmentDate: 1, appointmentTime: 1, expiresAt: 1 };
  const query = sendableQuery(settings);
  const [live, stale] = await Promise.all([
    Notification.find({ ...query, expiresAt: { $gt: instant } }, fields).lean(),
    Notification.find(
      { ...query, expiresAt: { $lte: instant }, createdAt: { $gte: new Date(instant.getTime() - REVIVE_WINDOW_MS) } },
      fields,
    ).lean(),
  ]);
  const ids = [...live, ...stale].map((n) => n.appointmentId).filter(Boolean);
  const appointments = ids.length
    ? await Appointment.find({ _id: { $in: ids } }, { qrDataUrl: 0, occupiedTicks: 0 }).lean()
    : [];
  const byId = new Map(appointments.map((a) => [String(a._id), a]));
  // Still in time but no longer true (cancelled or moved since it was queued): it will never go out
  // (deliver skips it), so it is not «pending» either (Tiago, 2026-12-11).
  const current = live.filter((n) => !n.appointmentId || stillValid(n, byId.get(String(n.appointmentId))));
  if (!stale.length) return { live: current, revivable: [] };
  const now = businessNow(settings);
  const revivable = [];
  for (const n of stale) {
    const appointment = byId.get(String(n.appointmentId));
    if (!stillValid(n, appointment) || !rebuildable(n, appointment)) continue;
    const left = minutesUntil(appointment, now);
    if (n.kind === 'reminder' ? left < REMINDER_MIN_MINUTES_LEFT : left <= 0) continue;
    revivable.push({ ...n, appointment });
  }
  return { live: current, revivable };
}

/** How many messages «Enviar todos» would send (no call to WhatsApp: fast enough for any page). */
export async function pendingSummary() {
  const settings = await getSettingsDoc();
  const prefs = notificationPrefs(settings);
  const sendable = await sendableMessages(settings);
  return {
    count: sendable.live.length + sendable.revivable.length,
    tomorrow: await tomorrowSummary({ settings, prefs, sendable }),
    enabled: whatsappConfigured() && prefs.whatsappEnabled,
  };
}

/**
 * «Enviar los de mañana»: tomorrow's date and how many messages that button would send (those
 * waiting for tomorrow's appointments plus the reminders it would queue). `dates`: the days of the
 * other pending messages, so «Enviar todos» can say what it would really send.
 */
async function tomorrowSummary({ settings, prefs, sendable }) {
  const now = businessNow(settings);
  const date = addDays(now.date, 1);
  const all = [...sendable.live, ...sendable.revivable];
  const waiting = all.filter((n) => n.appointmentDate === date).length;
  const reminders = prefs.reminders ? await queueDueReminders({ settings, prefs, now, onlyDate: date, anyTime: true, dryRun: true }) : 0;
  const dates = [...new Set(all.map((n) => n.appointmentDate).filter(Boolean))].sort();
  return { date, count: waiting + reminders, otherDates: dates.filter((d) => d !== date) };
}

/**
 * «Enviar todos los pendientes» from the panel: queues due reminders, gives revivable messages a new
 * deadline and sends as many as fit before the function limit, with a pause between sends. The
 * panel calls again while `remaining` > 0.
 * @param {{ startedAt?: number, budgetMs?: number, gapMs?: number }} [options] budgetMs: time from
 *   startedAt to the last send (the panel route counts from when it runs, after the login and the
 *   database, so it asks for less than the job)
 * @returns {Promise<{ sent: number, failed: number, skipped: number, remaining: number }>}
 */
export async function sendPendingNow({
  startedAt = currentInstant().getTime(),
  budgetMs = RUN_DEADLINE_MS,
  gapMs = env().isTest ? 0 : SEND_GAP_MS,
  scope = 'tomorrow',
  expectedDate = null,
} = {}) {
  const deadline = startedAt + budgetMs;
  if (!whatsappConfigured()) {
    throw new AppError(503, 'WhatsApp todavía no está conectado al servidor.', { code: 'WHATSAPP_NOT_CONFIGURED' });
  }
  const settings = await getSettingsDoc();
  const prefs = notificationPrefs(settings);
  if (!prefs.whatsappEnabled) {
    throw unprocessable('Los mensajes automáticos están apagados. Enciende «Enviar mensajes por WhatsApp» para enviarlos.', 'WHATSAPP_OFF');
  }
  let connection;
  try {
    connection = await connectionState({ timeoutMs: 6_000 });
  } catch {
    connection = 'unreachable';
  }
  if (connection !== 'open') {
    throw new AppError(409, 'WhatsApp no está conectado ahora mismo. Revisa la conexión y vuelve a intentarlo.', {
      code: 'WHATSAPP_NOT_CONNECTED',
    });
  }

  const now = businessNow(settings);
  // «Enviar los de mañana» touches only tomorrow's appointments; «Enviar todos» (asked twice in the
  // panel) everything pending. Tiago, 2026-12-11: «Enviar todos» sent a month of confirmations.
  const date = scope === 'all' ? null : addDays(now.date, 1);
  // The button said «mañana» for one day; past midnight it would be another: never send that one.
  if (date && expectedDate && expectedDate !== date) {
    throw new AppError(409, 'Ya cambió el día. Recarga la página para ver los mensajes de mañana.', { code: 'DATE_CHANGED' });
  }
  const forScope = (n) => !date || n.appointmentDate === date;
  if (prefs.reminders) {
    if (date) await queueDueReminders({ settings, prefs, now, onlyDate: date, anyTime: true });
    else await queueDueReminders({ settings, prefs, now });
  }
  await settleInterrupted(currentInstant());
  const { revivable } = await sendableMessages(settings);
  for (const n of revivable.filter(forScope)) {
    await Notification.updateOne({ _id: n._id, status: { $in: ['pending', 'failed'] } }, { $set: { expiresAt: expiryFor(n.kind, n.appointment, now) } });
  }
  const counts = await drainOutbox({ deadline, settings, limit: 50, gapMs, match: date ? { appointmentDate: date } : {} });
  const left = await sendableMessages(settings);
  return { ...counts, scope: date ? 'tomorrow' : 'all', date, remaining: [...left.live, ...left.revivable].filter(forScope).length };
}

// ---------- panel ----------

/**
 * One message for the panel. `appointment`: its appointment as it is now (for the card details);
 * `sendable`: «Enviar todos» would send it.
 */
export function serializeNotification(n, { appointment, sendable } = {}) {
  const waiting = n.status === 'pending' || (n.status === 'failed' && !n.uncertain);
  return {
    id: String(n._id),
    kind: n.kind,
    clientName: n.clientName || '',
    phone: n.phone,
    status: n.status,
    attempts: n.attempts || 0,
    lastError: n.lastError || '',
    // It may or may not have arrived (timeout or interrupted send): check the chat before «Reintentar».
    uncertain: n.status === 'failed' && Boolean(n.uncertain),
    // Never went out and never will by itself: its moment passed (e.g. the appointment already started).
    expired: waiting && sendable === false && new Date(n.expiresAt) <= currentInstant(),
    sendable: Boolean(sendable),
    withImage: Boolean(n.withImage),
    sentAt: n.sentAt || null,
    createdAt: n.createdAt,
    text: n.text,
    // What the card shows without opening the message: the appointment as the text describes it,
    // and its state now (it may have been cancelled or moved since).
    appointment: n.appointmentId
      ? {
          date: n.appointmentDate || appointment?.date || null,
          timeSlot: n.appointmentTime || appointment?.timeSlot || null,
          endTime: appointment?.endTime || null,
          serviceName: appointment?.serviceName || '',
          bookingCode: appointment?.bookingCode || '',
          status: appointment?.status || null,
          moved: Boolean(appointment && n.kind !== 'cancelled' && (appointment.date !== n.appointmentDate || appointment.timeSlot !== n.appointmentTime)),
        }
      : null,
  };
}

/** Panel rows with their appointment details and whether «Enviar todos» would send them. */
async function serializeForPanel(rows, sendableIds) {
  const ids = [...new Set(rows.map((n) => n.appointmentId).filter(Boolean).map(String))];
  const appointments = ids.length
    ? await Appointment.find({ _id: { $in: ids } }, { date: 1, timeSlot: 1, endTime: 1, serviceName: 1, bookingCode: 1, status: 1 }).lean()
    : [];
  const byId = new Map(appointments.map((a) => [String(a._id), a]));
  return rows.map((n) =>
    serializeNotification(n, { appointment: byId.get(String(n.appointmentId)), sendable: sendableIds.has(String(n._id)) }),
  );
}

const RECENT_LIMIT = 30;

/**
 * «Últimos mensajes»: the latest activity first, by when it went out (or was queued, if it has not),
 * so a message queued days ago and sent just now shows on top (Tiago, 2026-12-11). Without the
 * messages that never went out because the appointment was cancelled first: they will never go out
 * and only read as noise.
 */
async function recentForPanel(sendableIds) {
  // The filter runs in the query, before the limit: however many hidden rows there are, the list
  // still shows the latest RECENT_LIMIT visible ones.
  const rows = await Notification.aggregate([
    { $addFields: { lastActivity: { $ifNull: ['$sentAt', '$createdAt'] } } },
    { $sort: { lastActivity: -1, _id: -1 } },
    {
      $lookup: {
        from: Appointment.collection.name,
        localField: 'appointmentId',
        foreignField: '_id',
        pipeline: [{ $project: { status: 1 } }],
        as: 'forPanel',
      },
    },
    {
      // A message for an appointment cancelled before it could go out: it will never go out (the
      // «cancelada» notice itself stays, and so does one that may have arrived).
      $match: {
        $nor: [
          {
            kind: { $ne: 'cancelled' },
            status: { $ne: 'sent' },
            $or: [{ status: { $ne: 'failed' } }, { uncertain: { $ne: true } }],
            'forPanel.status': APPOINTMENT_STATUS.CANCELLED,
          },
        ],
      },
    },
    { $limit: RECENT_LIMIT },
    { $project: { lastActivity: 0, forPanel: 0 } },
  ]);
  return serializeForPanel(rows, sendableIds);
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
  const [sent24h, failed24h, { live, revivable }] = await Promise.all([
    Notification.countDocuments({ status: 'sent', sentAt: { $gte: since } }),
    Notification.countDocuments({ status: 'failed', updatedAt: { $gte: since } }),
    sendableMessages(settings),
  ]);
  const sendableIds = new Set([...live, ...revivable].map((n) => String(n._id)));
  const recent = await recentForPanel(sendableIds);
  const tomorrow = await tomorrowSummary({ settings, prefs: notificationPrefs(settings), sendable: { live, revivable } });
  // Everything «Enviar todos» would send, also those older than the last 30 (soonest first).
  const pendingRows = sendableIds.size
    ? await Notification.find({ _id: { $in: [...sendableIds] } }).sort({ appointmentDate: 1, appointmentTime: 1 }).limit(50).lean()
    : [];
  return {
    configured,
    instance,
    connection,
    prefs: notificationPrefs(settings),
    stats: { sent24h, failed24h, pending: sendableIds.size },
    tomorrow,
    pending: await serializeForPanel(pendingRows, sendableIds),
    recent,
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
    if (result.uncertain) throw new AppError(502, result.lastError, { code: 'WHATSAPP_TIMEOUT' });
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
  // One more attempt now, also for those the job never resends by itself (no WhatsApp: attempts
  // at the maximum; «No sabemos si llegó»: only by hand). If it then fails cleanly, the job keeps
  // the retries it has left.
  await Notification.updateOne({ _id: id }, { $set: { attempts: Math.min(existing.attempts, MAX_ATTEMPTS - 1) } });
  await deliver(id, { manual: true });
  const [message] = await serializeForPanel([await Notification.findById(id).lean()], new Set());
  return message;
}
