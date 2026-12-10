// Texts of the automatic WhatsApp messages (sent through Evolution API).
// Pure functions: the server sends them and the panel shows them as previews.
// WhatsApp formatting: *bold*, _italic_, ~strike~.

import { formatDateLong, formatDuration, formatTime } from './format.js';

export const REMINDER_MINUTES_OPTIONS = Object.freeze([30, 60, 90, 120, 180]);

export const DEFAULT_NOTIFICATIONS = Object.freeze({
  whatsappEnabled: true,
  confirmations: true,
  reminders: true,
  changes: true,
  reminderMinutes: 60,
});

// A reminder is not sent with less than this left: it would arrive too late to help.
export const REMINDER_MIN_MINUTES_LEFT = 10;
// If she booked (or moved) this close to the reminder time, the confirmation already did its job.
export const REMINDER_NOTICE_MARGIN = 30;

/**
 * Will this appointment get its reminder? One rule for the scheduled job (which queues it) and
 * for the confirmation and reschedule texts (which promise it).
 * @param {object} p
 * @param {number} p.minutesLeft minutes from now to the start
 * @param {number} [p.minutesSinceBooked] minutes since she booked (or last moved) it
 * @param {{reminders:boolean, reminderMinutes:number}} p.prefs
 */
export function willGetReminder({ minutesLeft, minutesSinceBooked = 0, prefs }) {
  if (!prefs?.reminders || minutesLeft < REMINDER_MIN_MINUTES_LEFT) return false;
  // Notice she had: from booking (or the last move) to the start.
  const notice = minutesLeft + Math.max(0, minutesSinceBooked);
  return notice >= prefs.reminderMinutes + REMINDER_NOTICE_MARGIN;
}

/** Without timing (panel previews) the switch decides; with it, only a reminder that will really go out. */
function promisesReminder(prefs, minutesLeft, minutesSinceBooked) {
  if (minutesLeft === undefined || minutesLeft === null) return Boolean(prefs.reminders);
  // Sent late (e.g. after an outage): the moment of the reminder may already be past.
  return minutesLeft > prefs.reminderMinutes && willGetReminder({ minutesLeft, minutesSinceBooked, prefs });
}

function firstName(clientName) {
  // Letters, accents, apostrophes and hyphens only, so a name never becomes a link: a dot ends
  // the first word («Ma.José» -> «Ma»), except the ordinal of «M.ª» / «M.º», which stays.
  const raw = String(clientName || '').trim().split(/\s+/)[0] || '';
  const first = (/^[\p{L}\p{M}'-]+(?:\.[ªº])?/u.exec(raw)?.[0] || '').replace(/^['-]+|['-]+$/g, '');
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : '';
}

function hello(clientName) {
  const name = firstName(clientName);
  return name ? `¡Hola, ${name}!` : '¡Hola!';
}

/** 60 -> «1 hora», 90 -> «1 hora y 30 minutos», 30 -> «30 minutos» */
export function humanizeMinutes(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h ? `${h} ${h === 1 ? 'hora' : 'horas'}` : '';
  const mins = m ? `${m} minutos` : '';
  return [hours, mins].filter(Boolean).join(' y ') || '0 minutos';
}

/** Where the client manages her appointments: the portal opens «Mis citas». */
export function manageUrl(appUrl) {
  return appUrl ? `${appUrl.replace(/\/+$/, '')}/?citas=1` : '';
}

function manageLine(appUrl) {
  const url = manageUrl(appUrl);
  return url ? `¿Necesitas cambiar la hora o cancelar? Entra aquí y toca «Mis citas»:\n${url}` : '';
}

function bookAgainLine(appUrl) {
  return appUrl ? `Cuando quieras, reserva de nuevo aquí:\n${appUrl.replace(/\/+$/, '')}` : '';
}

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** Blocks separated by one blank line; empty blocks disappear. */
function compose(blocks) {
  return blocks.filter(Boolean).join('\n\n');
}

/**
 * Sent right after booking (on the portal or from the panel).
 * @param {object} p
 * @param {string} p.businessName
 * @param {{clientName:string, serviceName:string, durationMinutes:number, date:string, timeSlot:string, endTime:string, bookingCode:string, source?:string}} p.appointment
 * @param {string} [p.appUrl]
 * @param {{reminders:boolean, reminderMinutes:number}} [p.prefs]
 * @param {number} [p.minutesLeft] minutes to the start; with it the reminder is promised only if it will go out
 * @param {number} [p.minutesSinceBooked] minutes since she booked (see willGetReminder)
 */
export function confirmationMessage({ businessName, appointment: a, appUrl = '', prefs = DEFAULT_NOTIFICATIONS, minutesLeft, minutesSinceBooked }) {
  const byPanel = a.source === 'admin';
  return compose([
    `${hello(a.clientName)} 💅✨`,
    byPanel
      ? `Te agendamos tu cita en *${businessName}* y quedó *confirmada*. ¡Qué alegría tenerte de vuelta!`
      : `Tu cita en *${businessName}* quedó *confirmada*. ¡Qué emoción atenderte!`,
    [
      `📅 *${formatDateLong(a.date)}*`,
      `⏰ *${formatTime(a.timeSlot)}* a ${formatTime(a.endTime)}`,
      `💖 ${a.serviceName} (${formatDuration(a.durationMinutes)})`,
      `🎟️ Código: *${a.bookingCode}*`,
    ].join('\n'),
    promisesReminder(prefs, minutesLeft, minutesSinceBooked)
      ? `🔔 Te escribo ${humanizeMinutes(prefs.reminderMinutes)} antes para recordártela.`
      : '',
    manageLine(appUrl),
    `¡Nos vemos pronto! 🌸\n_${businessName}_`,
  ]);
}

/**
 * Sent shortly before the appointment.
 * @param {object} p
 * @param {string} p.today business date (YYYY-MM-DD) when the reminder goes out
 * @param {number} p.minutesLeft minutes from now to the start
 */
export function reminderMessage({ businessName, appointment: a, today, minutesLeft }) {
  const when = a.date === today ? 'Hoy' : 'Mañana';
  const left = humanizeMinutes(Math.max(5, Math.round(minutesLeft / 5) * 5));
  return compose([
    `⏰ ${hello(a.clientName)} Tu cita es en *${left}*.`,
    `${when} a las *${formatTime(a.timeSlot)}* te esperamos en *${businessName}* para tu *${a.serviceName}* 💅`,
    `✨ Llega unos minutitos antes para empezar a tiempo y disfrutar tu momento.`,
    `🎟️ Tu código: *${a.bookingCode}*`,
    `Si te surgió algo, avísanos respondiendo este mensaje. 💜\n_${businessName}_`,
  ]);
}

/**
 * Sent when the appointment moves to another day or time (by her or by the salon).
 * `minutesLeft` / `minutesSinceBooked` work as in confirmationMessage (since the move).
 */
export function rescheduledMessage({ businessName, appointment: a, appUrl = '', prefs = DEFAULT_NOTIFICATIONS, minutesLeft, minutesSinceBooked }) {
  const byClient = a.rescheduledBy === 'client';
  const before = a.previousDate && a.previousTimeSlot
    ? `Antes: ~${formatDateLong(a.previousDate)}, ${formatTime(a.previousTimeSlot)}~`
    : '';
  return compose([
    byClient
      ? `🔄 ¡Listo, ${firstName(a.clientName) || 'linda'}! Tu cita fue *reagendada*.`
      : `🔄 ${hello(a.clientName)} Te escribimos de *${businessName}*: movimos tu cita a un nuevo horario.`,
    [
      before,
      `Ahora: 📅 *${formatDateLong(a.date)}* ⏰ *${formatTime(a.timeSlot)}*`,
      `💖 ${a.serviceName}`,
      `🎟️ Tu código sigue siendo *${a.bookingCode}*: el mismo ticket te sirve.`,
    ]
      .filter(Boolean)
      .join('\n'),
    promisesReminder(prefs, minutesLeft, minutesSinceBooked) ? `🔔 Te recuerdo ${humanizeMinutes(prefs.reminderMinutes)} antes.` : '',
    byClient ? manageLine(appUrl) : 'Si ese horario no te funciona, respóndenos por aquí y lo cuadramos. 🙏',
    `_${businessName}_`,
  ]);
}

/** Sent when the appointment is cancelled (by her or by the salon). */
export function cancelledMessage({ businessName, appointment: a, appUrl = '' }) {
  const when = `${lower(formatDateLong(a.date))} a las ${formatTime(a.timeSlot)}`;
  if (a.cancelledBy === 'client') {
    return compose([
      `${hello(a.clientName)} Tu cita de *${a.serviceName}* del ${when} quedó *cancelada*. ✅`,
      `Gracias por avisarnos con tiempo, así otra clienta puede aprovechar ese espacio. 💜`,
      bookAgainLine(appUrl),
      `_${businessName}_`,
    ]);
  }
  return compose([
    `${hello(a.clientName)} Te escribimos de *${businessName}*.`,
    `Tu cita de *${a.serviceName}* del ${when} fue *cancelada*. Disculpa las molestias. 🙏`,
    'Si quieres otra fecha, respóndenos por aquí y te buscamos un espacio.',
    bookAgainLine(appUrl),
  ]);
}

/** Sent from the panel to check that the connection works. */
export function testMessage({ businessName }) {
  return compose([
    `✅ ¡Funciona! Este es un mensaje de prueba de *${businessName}*.`,
    'Desde este número les llegan a tus clientas la confirmación de su cita, el recordatorio antes de venir y los avisos de cambios. 💅',
  ]);
}

/** Example appointment for the panel previews. */
export const SAMPLE_APPOINTMENT = Object.freeze({
  clientName: 'María González',
  serviceName: 'Manicura con esmaltado semipermanente',
  durationMinutes: 60,
  date: '2026-12-12',
  timeSlot: '15:00',
  endTime: '16:00',
  bookingCode: 'K7M2QX',
  source: 'online',
  previousDate: '2026-12-11',
  previousTimeSlot: '10:30',
  rescheduledBy: 'client',
  cancelledBy: 'client',
});
