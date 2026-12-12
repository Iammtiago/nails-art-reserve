// Texts of the automatic WhatsApp messages (sent through Evolution API).
// Pure functions: the server sends them and the panel shows them as previews.
// WhatsApp formatting: *bold*, _italic_, ~strike~.

import { formatDateLong, formatDuration, formatTime } from './format.js';
import { toMinutes } from './time.js';

// When the reminder goes out:
// - 'eveningBefore': the evening before the appointment at `reminderTime` (Tiago, 2026-12-10:
//   «el día anterior en la noche, 7 de la noche»). If that moment was already past when she booked,
//   it goes sameDayLead(prefs) before instead (the «¿Cuánto antes?» of the panel, Tiago 2026-12-11:
//   «si la cita es de hoy, lo envías 2 horas antes», 1 h 30 in his panel), never earlier than
//   FALLBACK_EARLIEST.
// - 'before': `reminderMinutes` before the start.
export const REMINDER_MODES = Object.freeze(['eveningBefore', 'before']);
export const REMINDER_MINUTES_OPTIONS = Object.freeze([30, 60, 90, 120, 180, 360, 720, 1440]);
export const REMINDER_TIME_OPTIONS = Object.freeze(['16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00']);
// The same-day reminder of the evening mode: at most 3 hours before (longer would be the evening again).
export const SAME_DAY_OPTIONS = Object.freeze([30, 60, 90, 120, 180]);
export const SAME_DAY_MAX_MINUTES = 180;
export const FALLBACK_EARLIEST = '07:00';

// Messages whose text Karen can rewrite from the panel. An empty template means the original text.
export const TEMPLATE_KINDS = Object.freeze(['confirmation', 'reminder', 'rescheduled', 'cancelled']);
// WhatsApp cuts image captions near 1024 characters; a template always fits under the ticket image.
export const TEMPLATE_MAX_CHARS = 1000;

export const DEFAULT_NOTIFICATIONS = Object.freeze({
  whatsappEnabled: true,
  confirmations: true,
  reminders: true,
  changes: true,
  reminderMode: 'eveningBefore',
  reminderTime: '19:00',
  reminderMinutes: 60,
  // The confirmation and the reschedule notice carry the QR ticket as an image (Tiago, 2026-12-10).
  ticketImage: true,
  // At 6:00 her own WhatsApp gets today's agenda: who reconfirmed and who still has to (Tiago, 2026-12-11).
  dailyAgenda: true,
  templates: Object.freeze({ confirmation: '', reminder: '', rescheduled: '', cancelled: '' }),
});

/** Minutes before the start of the same-day reminder in the evening mode (booked after the evening). */
export function sameDayLead(prefs) {
  const minutes = Number(prefs?.reminderMinutes);
  const value = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_NOTIFICATIONS.reminderMinutes;
  return Math.min(value, SAME_DAY_MAX_MINUTES);
}

/** Stored preferences with every default filled in (older documents miss the newer fields). */
export function withDefaultPrefs(stored) {
  const prefs = { ...DEFAULT_NOTIFICATIONS, ...(stored || {}) };
  prefs.templates = { ...DEFAULT_NOTIFICATIONS.templates, ...(stored?.templates || {}) };
  return prefs;
}

// A reminder is not sent with less than this left: it would arrive too late to help.
export const REMINDER_MIN_MINUTES_LEFT = 10;
// If she booked (or moved) this close to the reminder time, the confirmation already did its job.
export const REMINDER_NOTICE_MARGIN = 30;

/**
 * How many minutes before the start this appointment's reminder is due, or null when it gets
 * none. One rule for the scheduled job (which queues it) and for the confirmation and reschedule
 * texts (which promise it).
 * @param {object} p
 * @param {number} p.minutesLeft minutes from now to the start
 * @param {number} [p.minutesSinceBooked] minutes since she booked (or last moved) it
 * @param {string} [p.timeSlot] start time 'HH:mm' (needed for the evening mode)
 * @param {{reminders:boolean, reminderMode?:string, reminderTime?:string, reminderMinutes:number}} p.prefs
 * @param {boolean} [p.toldAtBooking] her confirmation (or the notice of her last move) went out
 *   when she booked: the texts themselves are that notice; the job checks it was really sent
 * @returns {number|null}
 */
export function reminderLead({ minutesLeft, minutesSinceBooked = 0, timeSlot, prefs, toldAtBooking = false }) {
  if (!prefs?.reminders || minutesLeft < REMINDER_MIN_MINUTES_LEFT) return null;
  // Notice she had: from booking (or the last move) to the start. It does not change as time passes.
  const notice = minutesLeft + Math.max(0, minutesSinceBooked);
  const fits = (lead) => notice >= lead + REMINDER_NOTICE_MARGIN;
  if (prefs.reminderMode !== 'eveningBefore' || !timeSlot) {
    return fits(prefs.reminderMinutes) ? prefs.reminderMinutes : null;
  }
  const start = toMinutes(timeSlot);
  // From the evening before at reminderTime to the start.
  const evening = 1440 - toMinutes(prefs.reminderTime || DEFAULT_NOTIFICATIONS.reminderTime) + start;
  if (fits(evening)) return evening;
  // She booked (or moved) it the day before, after the evening reminder, and the confirmation (or
  // the change notice) reached her then: that was her «noche anterior». Nothing more on the day
  // itself (Tiago, 2026-12-11). Without that message she still gets the reminder below.
  if (toldAtBooking && notice > start) return null;
  // The evening was already past (or too close) when she booked: a reminder a little before, but
  // never in the small hours.
  const fallback = sameDayLead(prefs);
  if (start - fallback < toMinutes(FALLBACK_EARLIEST)) return null;
  return fits(fallback) ? fallback : null;
}

/** Will this appointment get its reminder? (see reminderLead) */
export function willGetReminder(p) {
  return reminderLead(p) !== null;
}

/** «la noche anterior» / «1 hora antes»: when the reminder goes out, for the texts and the panel. */
export function reminderWhen(prefs, lead) {
  // The evening lead is always longer than the same-day one (10 h or more against 3 h at most).
  if (prefs?.reminderMode === 'eveningBefore' && (lead === null || lead === undefined || lead > SAME_DAY_MAX_MINUTES)) {
    return 'la noche anterior';
  }
  return `${humanizeMinutes(lead ?? prefs?.reminderMinutes ?? DEFAULT_NOTIFICATIONS.reminderMinutes)} antes`;
}

/**
 * When the text may promise a reminder, the words for it («la noche anterior»), else ''.
 * Without timing (panel previews) the switch decides; with it, only a reminder that will really go out.
 */
function promisedReminder(prefs, minutesLeft, minutesSinceBooked, timeSlot) {
  if (!prefs?.reminders) return '';
  if (minutesLeft === undefined || minutesLeft === null) return reminderWhen(prefs, null);
  // Only the confirmation and the change notice promise a reminder: they are the message she gets
  // when she books, so the job will find them sent.
  const lead = reminderLead({ minutesLeft, minutesSinceBooked, timeSlot, prefs, toldAtBooking: true });
  // Sent late (e.g. after an outage): the moment of the reminder may already be past.
  return lead !== null && minutesLeft > lead ? reminderWhen(prefs, lead) : '';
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
    reminderSentence(promisedReminder(prefs, minutesLeft, minutesSinceBooked, a.timeSlot)),
    manageLine(appUrl),
    `¡Nos vemos pronto! 🌸\n_${businessName}_`,
  ]);
}

function reminderSentence(when) {
  return when ? `🔔 Te escribo ${when} para recordártela.` : '';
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
  // The evening before, «tu cita es en 23 horas y 30 minutos» reads badly: name the day instead.
  const opening = minutesLeft > 180 ? `Te recordamos tu cita de *${lower(when)}*.` : `Tu cita es en *${left}*.`;
  return compose([
    `⏰ ${hello(a.clientName)} ${opening}`,
    `${when} a las *${formatTime(a.timeSlot)}* te esperamos en *${businessName}* para tu *${a.serviceName}* 💅`,
    `✨ Llega unos minutitos antes para empezar a tiempo y disfrutar tu momento.`,
    `🎟️ Tu código: *${a.bookingCode}*`,
    `¿Me confirmas si vienes? Respóndeme por aquí con tus palabras. 💜\n_${businessName}_`,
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
    (() => {
      const when = promisedReminder(prefs, minutesLeft, minutesSinceBooked, a.timeSlot);
      return when ? `🔔 Te recuerdo ${when}.` : '';
    })(),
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

// ---------- templates Karen can edit ----------

/**
 * Fields a template may use, written {nombre}. `kinds`: where the field has a value (elsewhere it
 * is empty and its line disappears).
 */
export const TEMPLATE_FIELDS = Object.freeze([
  { key: 'nombre', label: 'Nombre', hint: 'Primer nombre de la clienta' },
  { key: 'fecha', label: 'Fecha', hint: 'Viernes, 11 de diciembre' },
  { key: 'hora', label: 'Hora', hint: '6:30 p. m.' },
  { key: 'hora_fin', label: 'Hora fin', hint: 'Hora en que termina' },
  { key: 'cuando', label: 'Hoy / mañana', hint: '«hoy», «mañana» o la fecha' },
  { key: 'servicio', label: 'Servicio', hint: 'Nombre del servicio' },
  { key: 'duracion', label: 'Duración', hint: '1 h 30 min' },
  { key: 'codigo', label: 'Código', hint: 'Código del ticket' },
  { key: 'recordatorio', label: 'Aviso del recordatorio', hint: '«🔔 Te escribo la noche anterior…» (solo si sí sale)', kinds: ['confirmation', 'rescheduled'] },
  { key: 'antes', label: 'Horario anterior', hint: 'Fecha y hora tachadas de antes del cambio', kinds: ['rescheduled'] },
  { key: 'falta', label: 'Tiempo que falta', hint: '«1 hora», «23 horas»…', kinds: ['reminder'] },
  { key: 'enlace', label: 'Enlace «Mis citas»', hint: 'Para cambiar la hora o cancelar' },
  { key: 'reservar', label: 'Enlace para reservar', hint: 'La página de reservas' },
  { key: 'negocio', label: 'Negocio', hint: 'Nombre del negocio' },
]);

/** Starting point of each template in the editor: the original text written with fields. */
export const DEFAULT_TEMPLATES = Object.freeze({
  confirmation: [
    '¡Hola, {nombre}! 💅✨',
    '',
    'Tu cita en *{negocio}* quedó *confirmada*. ¡Qué emoción atenderte!',
    '',
    '📅 *{fecha}*',
    '⏰ *{hora}* a {hora_fin}',
    '💖 {servicio} ({duracion})',
    '🎟️ Código: *{codigo}*',
    '',
    '{recordatorio}',
    '',
    '¿Necesitas cambiar la hora o cancelar? Entra aquí y toca «Mis citas»:',
    '{enlace}',
    '',
    '¡Nos vemos pronto! 🌸',
    '_{negocio}_',
  ].join('\n'),
  reminder: [
    '⏰ ¡Hola, {nombre}! Te recordamos tu cita de *{cuando}* a las *{hora}* en *{negocio}* para tu *{servicio}* 💅',
    '',
    '✨ Llega unos minutitos antes para empezar a tiempo y disfrutar tu momento.',
    '',
    '🎟️ Tu código: *{codigo}*',
    '',
    '¿Me confirmas si vienes? Respóndeme por aquí con tus palabras. 💜',
    '_{negocio}_',
  ].join('\n'),
  rescheduled: [
    '🔄 ¡Hola, {nombre}! Tu cita en *{negocio}* fue *reagendada*.',
    '',
    '{antes}',
    'Ahora: 📅 *{fecha}* ⏰ *{hora}*',
    '💖 {servicio}',
    '🎟️ Tu código sigue siendo *{codigo}*: el mismo ticket te sirve.',
    '',
    '{recordatorio}',
    '',
    '¿Necesitas cambiar la hora o cancelar? Entra aquí y toca «Mis citas»:',
    '{enlace}',
    '',
    '_{negocio}_',
  ].join('\n'),
  cancelled: [
    '¡Hola, {nombre}! Tu cita en *{negocio}* quedó *cancelada*.',
    '',
    '📅 ~{fecha}, {hora}~',
    '💖 {servicio}',
    '',
    'Cuando quieras, reserva de nuevo aquí:',
    '{reservar}',
    '',
    '_{negocio}_',
  ].join('\n'),
});

/** Values of the template fields for one message. */
export function templateValues(kind, { businessName, appointment: a, appUrl = '', prefs = DEFAULT_NOTIFICATIONS, today, minutesLeft, minutesSinceBooked }) {
  const base = appUrl ? appUrl.replace(/\/+$/, '') : '';
  const when = !today || a.date === today ? 'hoy' : a.date > today && diffOneDay(today, a.date) ? 'mañana' : lower(formatDateLong(a.date));
  const promised = kind === 'confirmation' || kind === 'rescheduled' ? promisedReminder(prefs, minutesLeft, minutesSinceBooked, a.timeSlot) : '';
  return {
    nombre: firstName(a.clientName),
    fecha: formatDateLong(a.date),
    hora: formatTime(a.timeSlot),
    hora_fin: a.endTime ? formatTime(a.endTime) : '',
    cuando: when,
    servicio: a.serviceName || '',
    duracion: a.durationMinutes ? formatDuration(a.durationMinutes) : '',
    codigo: a.bookingCode || '',
    recordatorio: reminderSentence(promised),
    antes:
      kind === 'rescheduled' && a.previousDate && a.previousTimeSlot
        ? `Antes: ~${formatDateLong(a.previousDate)}, ${formatTime(a.previousTimeSlot)}~`
        : '',
    falta: kind === 'reminder' && Number.isFinite(minutesLeft) ? humanizeMinutes(Math.max(5, Math.round(minutesLeft / 5) * 5)) : '',
    enlace: manageUrl(appUrl),
    reservar: base,
    negocio: businessName || '',
  };
}

function diffOneDay(from, to) {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return ms === 86_400_000;
}

/**
 * Fills a template: {campo} takes its value in one pass (a value is never read as a field), unknown
 * fields stay as written, and a line left empty by an empty field disappears.
 */
export function renderTemplate(template, values) {
  const filled = String(template).replace(/\{([a-z_]+)\}/g, (match, key) => (Object.hasOwn(values, key) ? String(values[key] ?? '') : match));
  return filled
    .replace(/¡Hola, !/g, '¡Hola!')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The text of a message: Karen's template when she wrote one, otherwise the original (which also
 * adapts to who booked, moved or cancelled). Used by the server to send and by the panel to preview.
 * @param {'confirmation'|'reminder'|'rescheduled'|'cancelled'} kind
 * @param {{businessName:string, appointment:object, appUrl?:string, prefs?:object, today?:string, minutesLeft?:number, minutesSinceBooked?:number}} ctx
 */
export function renderMessage(kind, ctx) {
  const prefs = ctx.prefs || DEFAULT_NOTIFICATIONS;
  const custom = String(prefs.templates?.[kind] || '').trim();
  if (custom) return renderTemplate(custom, templateValues(kind, { ...ctx, prefs }));
  switch (kind) {
    case 'confirmation':
      return confirmationMessage({ ...ctx, prefs });
    case 'reminder':
      return reminderMessage({ ...ctx, today: ctx.today || ctx.appointment.date, minutesLeft: ctx.minutesLeft ?? 60 });
    case 'rescheduled':
      return rescheduledMessage({ ...ctx, prefs });
    case 'cancelled':
      return cancelledMessage(ctx);
    default:
      throw new Error(`unknown kind ${kind}`);
  }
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
