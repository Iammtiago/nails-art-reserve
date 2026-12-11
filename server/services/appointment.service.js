import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { whatsappSpellings } from '../../shared/phone.js';
import { DATE_REASON_LABELS, checkSlot, ticksFor } from '../../shared/schedule.js';
import { escapeRegex, nameSearchPatterns } from '../../shared/search.js';
import { toMinutes, toTime } from '../../shared/time.js';
import { generateBookingCode } from '../lib/booking-code.js';
import { AppError, conflict, isDuplicateKey, notFound, unprocessable } from '../lib/errors.js';
import { generateQrDataUrl, verificationUrl } from '../lib/qr.js';
import { Appointment } from '../models/index.js';
import { findActiveService, occupiedTicksOn } from './availability.service.js';
import { recordBooking, recordReschedule, recordVisit, undoVisit } from './client.service.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const MAX_CODE_ATTEMPTS = 6;

// ---------- serializers ----------

/** Full ticket, returned once to the client right after booking. */
export function serializeTicket(a) {
  return {
    id: String(a._id),
    clientName: a.clientName,
    clientPhone: a.clientPhone,
    serviceKey: a.serviceKey,
    serviceName: a.serviceName,
    durationMinutes: a.durationMinutes,
    date: a.date,
    timeSlot: a.timeSlot,
    endTime: a.endTime,
    bookingCode: a.bookingCode,
    qrDataUrl: a.qrDataUrl,
    status: a.status,
    createdAt: a.createdAt,
  };
}

/** What a phone lookup reveals: enough to recognise and cancel, no code or QR. */
export function serializeForPhoneLookup(a) {
  return {
    id: String(a._id),
    clientFirstName: String(a.clientName).split(' ')[0],
    // serviceKey and duration let the portal look up free times to reschedule.
    serviceKey: a.serviceKey,
    serviceName: a.serviceName,
    durationMinutes: a.durationMinutes,
    date: a.date,
    timeSlot: a.timeSlot,
    endTime: a.endTime,
    status: a.status,
  };
}

export function serializeForAdmin(a) {
  return {
    id: String(a._id),
    kind: a.kind || 'booking',
    source: a.source || 'online',
    clientName: a.clientName,
    clientPhone: a.clientPhone,
    serviceKey: a.serviceKey,
    serviceName: a.serviceName,
    durationMinutes: a.durationMinutes,
    date: a.date,
    timeSlot: a.timeSlot,
    endTime: a.endTime,
    bookingCode: a.bookingCode,
    status: a.status,
    cancelledAt: a.cancelledAt || null,
    cancelledBy: a.cancelledBy || null,
    completedAt: a.completedAt || null,
    rescheduledAt: a.rescheduledAt || null,
    rescheduledBy: a.rescheduledBy || null,
    previousDate: a.previousDate || null,
    previousTimeSlot: a.previousTimeSlot || null,
    // 6:00 reconfirmation (see agenda.service.js): confirmed | review | no_reply | cancel | reschedule
    reconfirmation: a.reconfirmation?.status
      ? { status: a.reconfirmation.status, reason: a.reconfirmation.reason || '', reply: a.reconfirmation.reply || '', by: a.reconfirmation.by || null }
      : null,
    createdAt: a.createdAt,
  };
}

const ADMIN_PROJECTION = { qrDataUrl: 0, occupiedTicks: 0, __v: 0 };
const NOT_BLOCK = { kind: { $ne: 'block' } };

/** Has the appointment already started (in the business timezone)? */
export function hasStarted(appointment, now) {
  if (appointment.date < now.date) return true;
  if (appointment.date > now.date) return false;
  return toMinutes(appointment.timeSlot) <= now.minutes;
}

// ---------- public booking ----------

/**
 * Books an appointment. The availability check gives a friendly early answer; the
 * unique (date, tick) index is what guarantees no double booking under concurrency.
 */
export async function createAppointment(input, { baseUrl }) {
  const settings = await getSettingsDoc();
  const service = findActiveService(settings, input.serviceKey);
  const now = businessNow(settings);
  const maxActive = settings.booking.maxActivePerPhone;

  // Her active appointments, however her number was typed (one WhatsApp account, one limit).
  const activeFilter = {
    clientPhone: { $in: whatsappSpellings(input.clientPhone) },
    status: APPOINTMENT_STATUS.CONFIRMED,
    date: { $gte: now.date },
  };
  const activeCount = await Appointment.countDocuments(activeFilter);
  if (activeCount >= maxActive) throw maxActiveReached(activeCount);

  const occupied = await occupiedTicksOn(input.date);
  const check = checkSlot({
    settings,
    date: input.date,
    time: input.timeSlot,
    durationMinutes: service.durationMinutes,
    occupied,
    now,
  });
  if (!check.ok) {
    if (check.reason === 'taken') throw conflict('Ese horario se acaba de ocupar. Elige otro, por favor.', 'SLOT_TAKEN');
    if (check.reason === 'invalid_time') throw unprocessable('Esa hora no está disponible para este servicio.', 'INVALID_TIME');
    throw unprocessable(DATE_REASON_LABELS[check.reason] || 'Esa fecha no está disponible.', 'DATE_UNAVAILABLE');
  }

  const start = toMinutes(input.timeSlot);
  const base = {
    kind: 'booking',
    source: 'online',
    clientName: input.clientName,
    clientPhone: input.clientPhone,
    serviceKey: service.key,
    serviceName: service.name,
    durationMinutes: service.durationMinutes,
    date: input.date,
    timeSlot: input.timeSlot,
    endTime: toTime(start + service.durationMinutes),
    occupiedTicks: ticksFor(start, service.durationMinutes),
    holdsSlot: true,
    status: APPOINTMENT_STATUS.CONFIRMED,
  };

  return insertBooking(base, { baseUrl, activeLimit: { filter: activeFilter, max: maxActive } });
}

function maxActiveReached(activeCount) {
  return unprocessable(
    `Este número ya tiene ${activeCount} ${activeCount === 1 ? 'cita activa' : 'citas activas'}. ` +
      'Cancela una o espera a ser atendida para reservar otra.',
    'MAX_ACTIVE_REACHED',
  );
}

/**
 * Inserts with a fresh unique code (retrying on code collisions). The unique tick index turns
 * an overlap into `takenError`. Bookings also get their QR and update the client directory.
 */
async function insertWithCode(doc, { baseUrl, takenError }) {
  const isBlock = doc.kind === 'block';
  let created = null;
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS && !created; attempt += 1) {
    const bookingCode = generateBookingCode();
    const qrDataUrl = isBlock ? undefined : await generateQrDataUrl(verificationUrl(baseUrl, bookingCode));
    try {
      created = await Appointment.create({ ...doc, bookingCode, qrDataUrl });
    } catch (error) {
      if (isDuplicateKey(error, 'bookingCode')) continue;
      if (isDuplicateKey(error)) throw takenError;
      throw error;
    }
  }
  if (!created) throw new AppError(503, 'No pudimos generar el código. Intenta de nuevo.', { code: 'CODE_EXHAUSTED' });
  return created.toObject();
}

async function insertBooking(base, { baseUrl, activeLimit }) {
  const created = await insertWithCode(base, {
    baseUrl,
    takenError: conflict('Ese horario se acaba de ocupar. Elige otro, por favor.', 'SLOT_TAKEN'),
  });
  if (activeLimit) {
    // Bookings at the same moment all pass the count before the insert: counted again once
    // stored, only the oldest `max` stay and the newer ones are taken back (their slot frees up).
    const kept = await Appointment.find(activeLimit.filter, { _id: 1 }).sort({ _id: 1 }).limit(activeLimit.max).lean();
    if (!kept.some((a) => String(a._id) === String(created._id))) {
      await Appointment.deleteOne({ _id: created._id });
      throw maxActiveReached(activeLimit.max);
    }
  }
  try {
    await recordBooking({ phone: base.clientPhone, name: base.clientName, date: base.date });
  } catch (error) {
    // The appointment is already safe; the directory can be repaired on the next booking.
    console.error('[appointments] could not update client directory', error);
  }
  // qrText lets the browser redraw the exact same QR on the downloadable ticket image.
  return { ...serializeTicket(created), qrText: verificationUrl(baseUrl, created.bookingCode) };
}

/** A start in the business «now» or later: the panel can book any time, but not in the past. */
function assertNotPast(date, startMinutes, now) {
  if (date < now.date || (date === now.date && startMinutes < now.minutes)) {
    throw unprocessable('Esa hora ya pasó. Elige una hora futura.', 'PAST_TIME');
  }
}

/** Ticks of [start, start + duration) already taken that day, as readable ranges for the error. */
function overlapMessage(occupied, ticks, what) {
  const clash = ticks.filter((t) => occupied.has(t));
  if (!clash.length) return null;
  return `${what} choca con otra cita u horario ocupado desde las ${clash[0]}. Elige otra hora.`;
}

/**
 * Appointment created from the panel (phone, WhatsApp or walk-in). Unlike the portal it ignores
 * opening hours, booking window, minimum lead time and the per-phone limit; it still refuses the
 * past and any overlap.
 */
export async function createAdminAppointment(input, { baseUrl }) {
  const settings = await getSettingsDoc();
  const service = findActiveService(settings, input.serviceKey);
  const now = businessNow(settings);
  const start = toMinutes(input.timeSlot);
  const end = start + service.durationMinutes;
  if (end > 24 * 60) throw unprocessable('El servicio no cabe en ese día. Elige una hora más temprano.', 'INVALID_TIME');
  assertNotPast(input.date, start, now);

  const ticks = ticksFor(start, service.durationMinutes);
  const clash = overlapMessage(await occupiedTicksOn(input.date), ticks, 'Esa cita');
  if (clash) throw conflict(clash, 'SLOT_TAKEN');

  return insertBooking(
    {
      kind: 'booking',
      source: 'admin',
      clientName: input.clientName,
      clientPhone: input.clientPhone,
      serviceKey: service.key,
      serviceName: service.name,
      durationMinutes: service.durationMinutes,
      date: input.date,
      timeSlot: input.timeSlot,
      endTime: toTime(end),
      occupiedTicks: ticks,
      holdsSlot: true,
      status: APPOINTMENT_STATUS.CONFIRMED,
    },
    { baseUrl },
  );
}

export const TIME_BLOCK_LABEL = 'Horario ocupado';

/** Reserves a time range for the salon itself; clients will not see it as free. */
export async function createTimeBlock({ date, start, end, reason }) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const startMinutes = toMinutes(start);
  const duration = toMinutes(end) - startMinutes;
  if (date < now.date) throw unprocessable('No se puede ocupar un día que ya pasó.', 'PAST_DATE');

  const ticks = ticksFor(startMinutes, duration);
  const clash = overlapMessage(await occupiedTicksOn(date), ticks, 'Ese rango');
  if (clash) throw conflict(clash, 'TIME_TAKEN');

  const created = await insertWithCode(
    {
      kind: 'block',
      source: 'admin',
      clientName: reason || TIME_BLOCK_LABEL,
      serviceKey: 'bloqueo',
      serviceName: TIME_BLOCK_LABEL,
      durationMinutes: duration,
      date,
      timeSlot: start,
      endTime: end,
      occupiedTicks: ticks,
      holdsSlot: true,
      status: APPOINTMENT_STATUS.CONFIRMED,
    },
    { takenError: conflict('Ese rango se acaba de ocupar. Elige otro.', 'TIME_TAKEN') },
  );
  return serializeForAdmin(created);
}

/** Active, still-cancellable appointments for a phone. */
export async function listActiveByPhone(phone) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const rows = await Appointment.find(
    { clientPhone: phone, status: APPOINTMENT_STATUS.CONFIRMED, date: { $gte: now.date } },
    { clientName: 1, serviceKey: 1, serviceName: 1, durationMinutes: 1, date: 1, timeSlot: 1, endTime: 1, status: 1 },
  )
    .sort({ date: 1, timeSlot: 1 })
    .lean();
  return rows.filter((a) => !hasStarted(a, now)).map(serializeForPhoneLookup);
}

export async function cancelByClient(id, phone) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const appointment = await Appointment.findById(id, { clientPhone: 1, status: 1, date: 1, timeSlot: 1 }).lean();
  if (!appointment || appointment.clientPhone !== phone) {
    throw notFound('No encontramos esa cita con ese número.', 'APPOINTMENT_NOT_FOUND');
  }
  if (appointment.status !== APPOINTMENT_STATUS.CONFIRMED) throw conflict('Esa cita ya no está activa.', 'NOT_ACTIVE');
  if (hasStarted(appointment, now)) {
    throw unprocessable('Esa cita ya empezó o pasó. Escríbenos por WhatsApp.', 'ALREADY_STARTED');
  }
  const updated = await Appointment.findOneAndUpdate(
    { _id: id, clientPhone: phone, status: APPOINTMENT_STATUS.CONFIRMED },
    {
      $set: {
        status: APPOINTMENT_STATUS.CANCELLED,
        holdsSlot: false,
        cancelledAt: new Date(),
        cancelledBy: 'client',
      },
    },
    { returnDocument: 'after', lean: true },
  );
  if (!updated) throw conflict('Esa cita ya no está activa.', 'NOT_ACTIVE');
  return serializeForPhoneLookup(updated);
}

// ---------- rescheduling ----------

const SLOT_TAKEN_MESSAGE = 'Ese horario se acaba de ocupar. Elige otro, por favor.';

const CHANGED_MESSAGE = 'Esta cita cambió mientras la editabas. Vuelve a abrirla.';
// The client moves her own appointment at most this many times (each move sends a WhatsApp);
// after that she writes to the salon. The salon's own moves have no cap.
export const MAX_CLIENT_RESCHEDULES = 3;
const RESCHEDULE_LIMIT_MESSAGE = `Ya cambiaste esta cita ${MAX_CLIENT_RESCHEDULES} veces. Para moverla otra vez, escríbenos por WhatsApp y te ayudamos.`;
const ATTENDED_MESSAGE = 'Esta cita ya fue atendida. Si la marcaste por error, toca «Quitar asistencia» primero.';

/**
 * A real visit (attended today or on a past day) is history: it is never moved or cancelled,
 * only «Quitar asistencia» (which can be redone). An attended appointment on a future day can
 * only be a mistaken «Asistió», so that one may move or be cancelled directly.
 */
function assertChangeable(current, now) {
  if (current.status === APPOINTMENT_STATUS.COMPLETED && current.date <= now.date) throw conflict(ATTENDED_MESSAGE, 'ATTENDED');
}

/** Client directory repairs never undo an appointment change that already happened. */
async function safeUndoVisit(phone) {
  try {
    await undoVisit({ phone });
  } catch (error) {
    console.error('[appointments] could not update client visits', error);
  }
}

/**
 * Moves a booking in place: same _id, booking code and QR, so the ticket the client already
 * has keeps working. The filter pins the current status, date and time, so two changes at once
 * cannot both win; the unique tick index still refuses any overlap with other appointments.
 * An appointment marked as attended by mistake goes back to pending when it moves.
 */
async function moveAppointment(current, { date, timeSlot, by }) {
  const start = toMinutes(timeSlot);
  const wasCompleted = current.status === APPOINTMENT_STATUS.COMPLETED;
  const update = {
    $set: {
      date,
      timeSlot,
      endTime: toTime(start + current.durationMinutes),
      occupiedTicks: ticksFor(start, current.durationMinutes),
      rescheduledAt: new Date(),
      rescheduledBy: by,
      previousDate: current.date,
      previousTimeSlot: current.timeSlot,
    },
    $inc: by === 'client' ? { rescheduleCount: 1, clientRescheduleCount: 1 } : { rescheduleCount: 1 },
    // A new time needs its own reconfirmation.
    $unset: { reconfirmation: 1 },
  };
  if (wasCompleted) {
    update.$set.status = APPOINTMENT_STATUS.CONFIRMED;
    update.$unset.completedAt = 1;
  }
  // The client's cap is part of the filter, so two moves at once cannot both get past it.
  const underCap = by === 'client' ? { clientRescheduleCount: { $not: { $gte: MAX_CLIENT_RESCHEDULES } } } : {};
  let updated;
  try {
    updated = await Appointment.findOneAndUpdate(
      { _id: current._id, status: current.status, holdsSlot: true, date: current.date, timeSlot: current.timeSlot, ...underCap },
      update,
      { returnDocument: 'after', lean: true, projection: ADMIN_PROJECTION, runValidators: true },
    );
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict(SLOT_TAKEN_MESSAGE, 'SLOT_TAKEN');
    throw error;
  }
  if (!updated) {
    if (by === 'client' && (await Appointment.exists({ _id: current._id, clientRescheduleCount: { $gte: MAX_CLIENT_RESCHEDULES } }))) {
      throw unprocessable(RESCHEDULE_LIMIT_MESSAGE, 'RESCHEDULE_LIMIT');
    }
    throw conflict(CHANGED_MESSAGE, 'NOT_ACTIVE');
  }
  try {
    await recordReschedule({ phone: updated.clientPhone, date: updated.date });
  } catch (error) {
    console.error('[appointments] could not update client directory after reschedule', error);
  }
  if (wasCompleted) await safeUndoVisit(updated.clientPhone);
  return updated;
}

function assertNewTime(current, date, timeSlot) {
  if (current.date === date && current.timeSlot === timeSlot) {
    throw unprocessable('Esa ya es la fecha y hora de la cita. Elige otra.', 'SAME_TIME');
  }
}

/** The client moves her own appointment, with the same rules as booking on the portal. */
export async function rescheduleByClient(id, { phone, date, timeSlot }) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const current = await Appointment.findById(id, ADMIN_PROJECTION).lean();
  if (!current || current.kind === 'block' || current.clientPhone !== phone) {
    throw notFound('No encontramos esa cita con ese número.', 'APPOINTMENT_NOT_FOUND');
  }
  if (current.status !== APPOINTMENT_STATUS.CONFIRMED) throw conflict('Esa cita ya no está activa.', 'NOT_ACTIVE');
  if (hasStarted(current, now)) {
    throw unprocessable('Esa cita ya empezó o pasó. Escríbenos por WhatsApp.', 'ALREADY_STARTED');
  }
  if ((current.clientRescheduleCount || 0) >= MAX_CLIENT_RESCHEDULES) throw unprocessable(RESCHEDULE_LIMIT_MESSAGE, 'RESCHEDULE_LIMIT');
  assertNewTime(current, date, timeSlot);

  const occupied = await occupiedTicksOn(date, { excludeId: current._id });
  const check = checkSlot({ settings, date, time: timeSlot, durationMinutes: current.durationMinutes, occupied, now });
  if (!check.ok) {
    if (check.reason === 'taken') throw conflict(SLOT_TAKEN_MESSAGE, 'SLOT_TAKEN');
    if (check.reason === 'invalid_time') throw unprocessable('Esa hora no está disponible para este servicio.', 'INVALID_TIME');
    throw unprocessable(DATE_REASON_LABELS[check.reason] || 'Esa fecha no está disponible.', 'DATE_UNAVAILABLE');
  }
  return serializeForPhoneLookup(await moveAppointment(current, { date, timeSlot, by: 'client' }));
}

/**
 * The salon moves an appointment from the panel, whatever day it is on (past, today or months
 * ahead). Like a manual booking the new time may be outside opening hours or past the booking
 * window, but never in the past or over an occupied range. A cancelled one cannot move: its
 * time was already freed, so it is booked again instead.
 */
export async function rescheduleByAdmin(id, { date, timeSlot }) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const current = await Appointment.findOne({ _id: id, ...NOT_BLOCK }, ADMIN_PROJECTION).lean();
  if (!current) throw notFound('Esa cita no existe.', 'APPOINTMENT_NOT_FOUND');
  if (current.status === APPOINTMENT_STATUS.CANCELLED) throw conflict('Esta cita está cancelada. Agenda una nueva.', 'NOT_ACTIVE');
  assertChangeable(current, now);
  assertNewTime(current, date, timeSlot);

  const start = toMinutes(timeSlot);
  if (start + current.durationMinutes > 24 * 60) throw unprocessable('El servicio no cabe en ese día. Elige una hora más temprano.', 'INVALID_TIME');
  assertNotPast(date, start, now);
  const clash = overlapMessage(await occupiedTicksOn(date, { excludeId: current._id }), ticksFor(start, current.durationMinutes), 'Esa hora');
  if (clash) throw conflict(clash, 'SLOT_TAKEN');

  return serializeForAdmin(await moveAppointment(current, { date, timeSlot, by: 'admin' }));
}

// ---------- admin ----------

/**
 * Cancels from the panel, whatever day the appointment is on. One marked as attended on a
 * future day (a mistake) can be cancelled too: that visit stops counting for the client.
 */
export async function cancelByAdmin(id) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const current = await Appointment.findById(id, { status: 1, clientPhone: 1, date: 1 }).lean();
  if (!current) throw notFound('Esa cita no existe.', 'APPOINTMENT_NOT_FOUND');
  if (current.status === APPOINTMENT_STATUS.CANCELLED) throw conflict('Esta cita ya estaba cancelada.', 'NOT_ACTIVE');
  assertChangeable(current, now);
  const updated = await Appointment.findOneAndUpdate(
    { _id: id, status: current.status },
    {
      $set: {
        status: APPOINTMENT_STATUS.CANCELLED,
        holdsSlot: false,
        cancelledAt: new Date(),
        cancelledBy: 'admin',
      },
      $unset: { completedAt: 1 },
    },
    { returnDocument: 'after', lean: true, projection: ADMIN_PROJECTION },
  );
  if (!updated) throw conflict(CHANGED_MESSAGE, 'NOT_ACTIVE');
  if (current.status === APPOINTMENT_STATUS.COMPLETED) await safeUndoVisit(updated.clientPhone);
  return serializeForAdmin(updated);
}

const FUTURE_VISIT_MESSAGE = 'Esta cita es para otro día. Marca la asistencia ese día o reagéndala para hoy.';

/** Attendance is for today or a past day: a future one cannot have been attended yet. */
export async function completeAppointment(id) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const updated = await Appointment.findOneAndUpdate(
    { _id: id, status: APPOINTMENT_STATUS.CONFIRMED, kind: { $ne: 'block' }, date: { $lte: now.date } },
    { $set: { status: APPOINTMENT_STATUS.COMPLETED, completedAt: new Date() } },
    { returnDocument: 'after', lean: true, projection: ADMIN_PROJECTION },
  );
  if (!updated) {
    const existing = await Appointment.findById(id, { status: 1, date: 1 }).lean();
    if (!existing) throw notFound('Esa cita no existe.', 'APPOINTMENT_NOT_FOUND');
    if (existing.status === APPOINTMENT_STATUS.COMPLETED) throw conflict('Esta cita ya estaba marcada como atendida.', 'ALREADY_COMPLETED');
    if (existing.status === APPOINTMENT_STATUS.CANCELLED) throw conflict('Esta cita está cancelada; no se puede marcar asistencia.', 'CANCELLED');
    if (existing.date > now.date) throw unprocessable(FUTURE_VISIT_MESSAGE, 'FUTURE_DATE');
    throw conflict(CHANGED_MESSAGE, 'NOT_ACTIVE');
  }
  try {
    await recordVisit({ phone: updated.clientPhone, name: updated.clientName, date: updated.date });
  } catch (error) {
    console.error('[appointments] could not record visit', error);
  }
  return serializeForAdmin(updated);
}

/** «Quitar asistencia»: an appointment marked as attended by mistake goes back to pending. */
export async function reopenAppointment(id) {
  const updated = await Appointment.findOneAndUpdate(
    { _id: id, status: APPOINTMENT_STATUS.COMPLETED, ...NOT_BLOCK },
    { $set: { status: APPOINTMENT_STATUS.CONFIRMED }, $unset: { completedAt: 1 } },
    { returnDocument: 'after', lean: true, projection: ADMIN_PROJECTION },
  );
  if (!updated) {
    const existing = await Appointment.findOne({ _id: id, ...NOT_BLOCK }, { status: 1 }).lean();
    if (!existing) throw notFound('Esa cita no existe.', 'APPOINTMENT_NOT_FOUND');
    throw conflict('Esta cita no está marcada como atendida.', 'NOT_COMPLETED');
  }
  await safeUndoVisit(updated.clientPhone);
  return serializeForAdmin(updated);
}

/** Looks a code up for the scanner and optionally marks attendance. */
export async function verifyCode(code, { markAttended = false } = {}) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const found = await Appointment.findOne({ bookingCode: code, kind: { $ne: 'block' } }, ADMIN_PROJECTION).lean();
  if (!found) throw notFound('No encontramos ninguna cita con ese código.', 'CODE_NOT_FOUND');

  let appointment = serializeForAdmin(found);
  let attended = false;
  if (markAttended) {
    appointment = await completeAppointment(found._id);
    attended = true;
  }

  const warnings = [];
  if (appointment.status === APPOINTMENT_STATUS.CANCELLED) warnings.push('Esta cita está cancelada.');
  if (!attended && appointment.status === APPOINTMENT_STATUS.COMPLETED) warnings.push('Esta cita ya fue marcada como atendida.');
  if (appointment.date < now.date) warnings.push('Esta cita era para un día anterior.');
  if (appointment.date > now.date) {
    warnings.push(
      appointment.status === APPOINTMENT_STATUS.CONFIRMED
        ? 'Esta cita es para otro día. Para marcar la asistencia hoy, reagéndala para hoy desde Citas.'
        : 'Esta cita es para otro día.',
    );
  }
  const canMarkAttended = appointment.status === APPOINTMENT_STATUS.CONFIRMED && appointment.date <= now.date;
  return { appointment, attended, warnings, canMarkAttended, now };
}

const CANCELLED = APPOINTMENT_STATUS.CANCELLED;

/**
 * «Próximas»: every appointment still ahead and not cancelled (today's only while pending).
 * Future ones marked as attended by mistake stay here, so they can be fixed.
 */
function upcomingFilter(now) {
  return {
    status: { $ne: CANCELLED },
    $or: [{ date: { $gt: now.date } }, { date: now.date, status: APPOINTMENT_STATUS.CONFIRMED }],
  };
}

/** Name (accents and word order ignored), phone digits or booking code. */
function searchFilter(query) {
  const or = [];
  const words = nameSearchPatterns(query);
  if (words.length) or.push({ $and: words.map((word) => ({ clientName: { $regex: word, $options: 'i' } })) });
  const digits = query.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length >= 3) or.push({ clientPhone: { $regex: escapeRegex(digits) } });
  if (/^[A-Za-z0-9]{6}$/.test(query)) or.push({ bookingCode: query.toUpperCase() });
  // Nothing searchable (only symbols): nothing matches.
  return or.length ? { $or: or } : { _id: null };
}

// _id last keeps pages stable when two appointments share date and time (a cancelled one and its replacement).
const ASCENDING = { date: 1, timeSlot: 1, _id: 1 };
const DESCENDING = { date: -1, timeSlot: -1, _id: -1 };

/**
 * One page of «Todas» without a date: from today on first (soonest first), then the past
 * (most recent first). So the landing page opens on today's clients, not on next month's.
 */
async function aheadThenPast(filter, now, { page, limit }) {
  const ahead = { $and: [filter, { date: { $gte: now.date } }] };
  const past = { $and: [filter, { date: { $lt: now.date } }] };
  const aheadTotal = await Appointment.countDocuments(ahead);
  const skip = (page - 1) * limit;
  const items = [];
  if (skip < aheadTotal) {
    items.push(...(await Appointment.find(ahead, ADMIN_PROJECTION).sort(ASCENDING).skip(skip).limit(limit).lean()));
  }
  const missing = limit - items.length;
  if (missing > 0) {
    const pastSkip = Math.max(0, skip - aheadTotal);
    items.push(...(await Appointment.find(past, ADMIN_PROJECTION).sort(DESCENDING).skip(pastSkip).limit(missing).lean()));
  }
  return items;
}

export async function listAppointments({ view, date, q, page, limit }) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  // Time blocks live in the calendar, not in the Citas list or its counters.
  const conditions = [NOT_BLOCK];
  let sort = DESCENDING;

  switch (view) {
    case 'today':
      // Same rule as its counter: today's appointments that were not cancelled.
      conditions.push({ date: now.date, status: { $ne: CANCELLED } });
      sort = ASCENDING;
      break;
    case 'upcoming':
      conditions.push(upcomingFilter(now));
      sort = ASCENDING;
      break;
    case 'completed':
      conditions.push({ status: APPOINTMENT_STATUS.COMPLETED });
      break;
    case 'cancelled':
      conditions.push({ status: CANCELLED });
      break;
    default:
      break;
  }
  // The date narrows the view; a date outside it (a past day in «Próximas») simply finds nothing.
  // One day reads in time order.
  if (date) {
    conditions.push({ date });
    sort = ASCENDING;
  }
  const query = (q || '').trim();
  if (query) conditions.push(searchFilter(query));
  const filter = { $and: conditions };
  const loadItems = () =>
    view === 'all' && !date
      ? aheadThenPast(filter, now, { page, limit })
      : Appointment.find(filter, ADMIN_PROJECTION)
          .sort(sort)
          .skip((page - 1) * limit)
          .limit(limit)
          .lean();

  const [items, total, today, upcoming, completed, cancelled, all] = await Promise.all([
    loadItems(),
    Appointment.countDocuments(filter),
    Appointment.countDocuments({ ...NOT_BLOCK, date: now.date, status: { $ne: CANCELLED } }),
    Appointment.countDocuments({ $and: [NOT_BLOCK, upcomingFilter(now)] }),
    Appointment.countDocuments({ ...NOT_BLOCK, status: APPOINTMENT_STATUS.COMPLETED }),
    Appointment.countDocuments({ ...NOT_BLOCK, status: CANCELLED }),
    Appointment.countDocuments(NOT_BLOCK),
  ]);

  return {
    items: items.map(serializeForAdmin),
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
    summary: { all, today, upcoming, completed, cancelled },
    now,
  };
}

/**
 * The full ticket (QR included) of one booking, so the panel can download it again.
 * Old documents without a stored QR get it generated on the fly.
 */
export async function getAdminTicket(id, { baseUrl }) {
  const appointment = await Appointment.findOne({ _id: id, ...NOT_BLOCK }).lean();
  if (!appointment) throw notFound('Esa cita no existe.');
  const qrText = verificationUrl(baseUrl, appointment.bookingCode);
  const qrDataUrl = appointment.qrDataUrl || (await generateQrDataUrl(qrText));
  return { ...serializeTicket({ ...appointment, qrDataUrl }), qrText };
}
