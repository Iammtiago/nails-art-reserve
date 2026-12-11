// Reconfirmation and «Agenda de hoy» (Tiago, 2026-12-11).
//
// 1. The reminder the evening before asks her to reconfirm, in her own words (no «responde 1»).
// 2. Evolution posts every incoming WhatsApp message to /api/webhooks/whatsapp/<token>. Only
//    messages from numbers with an appointment today or tomorrow are stored (InboundMessage).
// 3. At 6:00 (cron-job.org → /api/cron/agenda) each appointment of the day gets a state:
//    - no reply → «no respondió»; only audio, photo or sticker → «por revisar» (never sent to the AI);
//    - text → Gemini reads it with the date and time and answers CONFIRMA, CANCELA, QUIERE_REAGENDAR
//      or DUDA with a confidence. Only CONFIRMA with high confidence marks the appointment as
//      reconfirmed. Cancel or reschedule only flag it: nothing is cancelled or moved by itself.
//    Golden rule: when unsure, it never confirms. Gemini down = everything «por revisar».
// 4. Right after, the salon's own WhatsApp (chat with itself) gets the day's agenda, the ones to
//    check first, with their numbers so one tap opens the client's chat.
//
// Privacy: Gemini only gets her reply text with the date, time and service. Never a name or phone.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { formatDateLong, formatTime } from '../../shared/format.js';
import { formatPhone, whatsappSpellings } from '../../shared/phone.js';
import { addDays } from '../../shared/time.js';
import { env } from '../config/env.js';
import { currentInstant } from '../lib/clock.js';
import { evolutionConfig, instanceInfo, setWebhook, whatsappConfigured } from '../lib/evolution.js';
import { isDuplicateKey } from '../lib/errors.js';
import { Appointment, InboundMessage, Notification, Settings } from '../models/index.js';
import { GEMINI_API_REVISION, GEMINI_URL, geminiConfig, outputText } from './insights.service.js';
import { deliverNotification } from './notification.service.js';
import { businessNow, getSettingsDoc, notificationPrefs } from './settings.service.js';

const HOUR_MS = 60 * 60 * 1000;
// The cron run must end before Vercel's 15 s limit (counted from the request's arrival).
const RUN_DEADLINE_MS = 13_000;
// What the send needs after Gemini: the self-chat lookup, the send itself and its DB write.
const SEND_RESERVE_MS = 6_000;
const GEMINI_MAX_WAIT_MS = 6_000;
const GEMINI_MIN_WAIT_MS = 1_500;
// Below this confidence the AI's answer is not trusted: the salon checks.
export const MIN_CONFIDENCE = 0.8;
// Replies older than this before the appointment are not about this appointment.
const REPLY_WINDOW_MS = 36 * HOUR_MS;
const MAX_TEXT = 1000;
const AI_TEXT_PER_CLIENT = 600;

export const INTENTS = ['CONFIRMA', 'CANCELA', 'QUIERE_REAGENDAR', 'DUDA'];

// ---------- webhook ----------

/** Secret part of the webhook URL, derived from the Evolution key (no extra variable to set). */
export function webhookToken() {
  const { apiKey } = evolutionConfig();
  if (!apiKey) return '';
  return createHmac('sha256', apiKey).update('nails-art-webhook-v1').digest('hex').slice(0, 40);
}

export function webhookUrl() {
  const { appUrl } = env();
  const token = webhookToken();
  return appUrl && token ? `${appUrl}/api/webhooks/whatsapp/${token}` : '';
}

/** Constant-time check of the token in the URL. */
export function validWebhookToken(given) {
  const expected = webhookToken();
  if (!expected || typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Registers our webhook in Evolution when it is not registered yet (or the URL changed). Cheap
 * when nothing changed: one settings read. Never throws.
 */
export async function ensureWebhook({ settings, timeoutMs = 3_000 } = {}) {
  try {
    const url = webhookUrl();
    if (!url || !whatsappConfigured()) return 'skipped';
    const hash = createHash('sha256').update(url).digest('hex');
    const current = settings || (await getSettingsDoc());
    if (current.whatsappWebhookHash === hash) return 'ok';
    await setWebhook(url, { timeoutMs });
    await Settings.updateOne({ key: 'main' }, { $set: { whatsappWebhookHash: hash } });
    return 'registered';
  } catch (error) {
    console.error('[agenda] could not register the webhook', error?.message);
    return 'failed';
  }
}

/** The phone (digits) of a WhatsApp JID, or '' for groups, broadcasts and hidden (@lid) ids. */
function phoneOfJid(jid) {
  const match = /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(String(jid || ''));
  return match ? match[1] : '';
}

/** Kind and text of an Evolution message (null for edits, deletions and other noise). */
export function readMessage(message, messageType) {
  const m = message || {};
  const cut = (text) => String(text || '').trim().slice(0, MAX_TEXT);
  if (typeof m.conversation === 'string') return { type: 'text', text: cut(m.conversation) };
  if (m.extendedTextMessage) return { type: 'text', text: cut(m.extendedTextMessage.text) };
  // A 👍 or ❤️ on the reminder says something too: Gemini reads it as text.
  if (m.reactionMessage) return m.reactionMessage.text ? { type: 'text', text: `(reaccionó con ${cut(m.reactionMessage.text)})` } : null;
  if (m.audioMessage || messageType === 'audioMessage') return { type: 'audio', text: '' };
  if (m.imageMessage) return { type: 'image', text: cut(m.imageMessage.caption) };
  if (m.videoMessage) return { type: 'video', text: cut(m.videoMessage.caption) };
  if (m.stickerMessage) return { type: 'sticker', text: '' };
  if (m.protocolMessage || m.editedMessage || m.senderKeyDistributionMessage) return null;
  return messageType ? { type: 'other', text: '' } : null;
}

/**
 * One webhook call from Evolution. Stores the client messages that can be about an appointment
 * of today or tomorrow; ignores everything else (our own messages, groups, other chats).
 * @returns {Promise<{ stored: number }>}
 */
export async function handleWebhook(body) {
  const event = String(body?.event || '').toLowerCase().replace(/_/g, '.');
  if (event !== 'messages.upsert') return { stored: 0 };
  const items = Array.isArray(body?.data) ? body.data : body?.data ? [body.data] : [];
  if (!items.length) return { stored: 0 };

  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const dates = [now.date, addDays(now.date, 1)];
  let stored = 0;
  for (const item of items.slice(0, 20)) {
    const key = item?.key || {};
    if (key.fromMe || !key.id) continue;
    // Newer WhatsApp hides the number behind an @lid id and sends it apart.
    const phone = phoneOfJid(key.remoteJid) || phoneOfJid(key.remoteJidAlt) || phoneOfJid(key.senderPn) || phoneOfJid(item.senderPn);
    if (!phone) continue;
    const content = readMessage(item.message, item.messageType);
    if (!content) continue;
    const appointment = await Appointment.findOne(
      { kind: { $ne: 'block' }, status: APPOINTMENT_STATUS.CONFIRMED, clientPhone: { $in: whatsappSpellings(phone) }, date: { $in: dates } },
      { _id: 1 },
    )
      .sort({ date: 1, timeSlot: 1 })
      .lean();
    if (!appointment) continue;
    const seconds = Number(item.messageTimestamp);
    const receivedAt = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : currentInstant();
    try {
      await InboundMessage.create({ providerId: String(key.id).slice(0, 120), phone, appointmentId: appointment._id, ...content, receivedAt });
      stored += 1;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
  return { stored };
}

// ---------- reading the replies ----------

const REASONS = {
  no_reply: 'no respondió',
  audio: 'mandó un audio',
  image: 'mandó una foto',
  video: 'mandó un video',
  sticker: 'mandó un sticker',
  other: 'mandó un archivo',
  doubt: 'respuesta dudosa',
  cancel: 'quiere cancelar',
  reschedule: 'quiere reagendar',
  ai_down: 'no se pudo leer su respuesta',
};

const SYSTEM_INSTRUCTION = [
  'Eres el asistente de una manicurista en Venezuela. La noche anterior a cada cita le pide a la clienta por WhatsApp que confirme si viene.',
  'Para cada clienta recibes los datos de su cita y lo que respondió, con sus propias palabras (español venezolano, informal, con emojis o errores).',
  'Decide una sola opción: CONFIRMA (sí viene), CANCELA (no viene), QUIERE_REAGENDAR (pide otro día u hora) o DUDA (no queda claro, pregunta algo, o solo saluda o agradece sin decir si viene).',
  'confidence va de 0 a 1. Si no estás segura, usa DUDA o una confianza baja: es mejor que la manicurista revise de más a marcar mal una cita.',
  'Responde solo con el JSON pedido, un resultado por cada id recibido.',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          intent: { type: 'string', enum: INTENTS },
          confidence: { type: 'number' },
        },
        required: ['id', 'intent', 'confidence'],
      },
    },
  },
  required: ['results'],
};

const replySchema = z.object({
  results: z.array(z.object({ id: z.string(), intent: z.enum(INTENTS), confidence: z.number().min(0).max(1) })),
});

/**
 * One Gemini call for every client who answered with text.
 * @param {{ id: string, date: string, time: string, service: string, reply: string }[]} items
 * @returns {Promise<Map<string, { intent: string, confidence: number }>>} throws when Gemini fails
 */
export async function classifyReplies(items, { timeoutMs }) {
  const { apiKey, model } = geminiConfig();
  if (!apiKey) throw new Error('GEMINI_API_KEY missing');
  const input = items.map((i) => ({ id: i.id, cita: { fecha: i.date, hora: i.time, servicio: i.service }, respuesta: i.reply }));
  const response = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': GEMINI_API_REVISION },
    body: JSON.stringify({
      model,
      system_instruction: SYSTEM_INSTRUCTION,
      input: `Clasifica estas respuestas y responde solo con el JSON pedido.\n\n${JSON.stringify(input)}`,
      response_format: { type: 'text', mime_type: 'application/json', schema: RESPONSE_SCHEMA },
      generation_config: { thinking_level: 'low' },
      store: false,
    }),
    signal: AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs))),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Gemini ${response.status}`);
  const text = outputText(JSON.parse(raw))
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const parsed = replySchema.parse(JSON.parse(text));
  return new Map(parsed.results.map((r) => [r.id, { intent: r.intent, confidence: r.confidence }]));
}

/** State for one appointment from Gemini's answer. Only a sure CONFIRMA confirms. */
export function decide(answer) {
  if (!answer) return { status: 'review', reason: REASONS.ai_down };
  const sure = answer.confidence >= MIN_CONFIDENCE;
  if (answer.intent === 'CONFIRMA' && sure) return { status: 'confirmed', reason: '' };
  if (answer.intent === 'CANCELA' && sure) return { status: 'cancel', reason: REASONS.cancel };
  if (answer.intent === 'QUIERE_REAGENDAR' && sure) return { status: 'reschedule', reason: REASONS.reschedule };
  return { status: 'review', reason: REASONS.doubt };
}

/** When her reminder went out (replies before it are about something else), else 36 h back. */
async function repliesSince(appointment) {
  const reminder = await Notification.findOne(
    { appointmentId: appointment._id, kind: 'reminder', status: 'sent', appointmentDate: appointment.date, appointmentTime: appointment.timeSlot },
    { sentAt: 1 },
  )
    .sort({ sentAt: -1 })
    .lean();
  return reminder?.sentAt || new Date(currentInstant().getTime() - REPLY_WINDOW_MS);
}

/**
 * Gives every appointment of `date` its reconfirmation state and saves it. The salon's own choice
 * (by: 'salon') is never overwritten, and a state the job already decided today is reused, so
 * running the job twice does not call Gemini twice.
 */
export async function reconfirmDay({ date, deadline }) {
  const appointments = await Appointment.find(
    { kind: { $ne: 'block' }, status: APPOINTMENT_STATUS.CONFIRMED, date },
    { qrDataUrl: 0, occupiedTicks: 0 },
  )
    .sort({ timeSlot: 1 })
    .lean();
  const today = currentInstant().getTime();
  const decided = new Map();
  const toAsk = [];
  for (const a of appointments) {
    const r = a.reconfirmation;
    if (r?.status && (r.by === 'salon' || (r.decidedAt && today - new Date(r.decidedAt).getTime() < 12 * HOUR_MS))) {
      decided.set(String(a._id), { status: r.status, reason: r.reason || '', reply: r.reply || '', by: r.by, keep: true });
      continue;
    }
    const replies = await InboundMessage.find({ appointmentId: a._id, receivedAt: { $gte: await repliesSince(a) } })
      .sort({ receivedAt: 1 })
      .lean();
    if (!replies.length) {
      decided.set(String(a._id), { status: 'no_reply', reason: REASONS.no_reply, reply: '', by: 'job' });
      continue;
    }
    const text = replies.map((m) => m.text).filter(Boolean).join(' / ').slice(0, AI_TEXT_PER_CLIENT);
    if (!text) {
      // Audio, photo or sticker only: never sent to the AI.
      const kind = replies.at(-1).type;
      decided.set(String(a._id), { status: 'review', reason: REASONS[kind] || REASONS.other, reply: '', by: 'job' });
      continue;
    }
    toAsk.push({ id: String(a._id), date: formatDateLong(a.date), time: formatTime(a.timeSlot), service: a.serviceName, reply: text });
  }

  if (toAsk.length) {
    let answers = null;
    const wait = Math.min(GEMINI_MAX_WAIT_MS, deadline - currentInstant().getTime() - SEND_RESERVE_MS);
    if (wait >= GEMINI_MIN_WAIT_MS) {
      try {
        answers = await classifyReplies(toAsk, { timeoutMs: wait });
      } catch (error) {
        console.error('[agenda] Gemini could not read the replies', error?.name === 'TimeoutError' ? 'timeout' : error?.message);
      }
    }
    for (const item of toAsk) {
      const state = answers ? decide(answers.get(item.id)) : { status: 'review', reason: REASONS.ai_down };
      decided.set(item.id, { ...state, reply: item.reply.slice(0, 500), by: answers ? 'ai' : 'job' });
    }
  }

  const decidedAt = currentInstant();
  const writes = appointments
    .map((a) => ({ a, d: decided.get(String(a._id)) }))
    .filter(({ d }) => d && !d.keep)
    .map(({ a, d }) => ({
      updateOne: {
        filter: { _id: a._id, 'reconfirmation.by': { $ne: 'salon' } },
        update: { $set: { reconfirmation: { status: d.status, reason: d.reason, reply: d.reply, by: d.by, decidedAt } } },
      },
    }));
  if (writes.length) await Appointment.bulkWrite(writes, { ordered: false });
  return appointments.map((a) => ({ appointment: a, ...decided.get(String(a._id)) }));
}

// ---------- the 6:00 message ----------

const NEEDS_LOOK = new Set(['review', 'no_reply', 'cancel', 'reschedule']);

/** «Agenda de hoy» for the salon's own chat. */
export function agendaText({ date, rows, appUrl = '' }) {
  const title = `📋 *Agenda de hoy · ${formatDateLong(date).toLowerCase()}*`;
  if (!rows.length) return `${title}\n\nHoy no tienes citas. ¡Disfruta el día! 🌸`;
  const line = (r) => {
    const a = r.appointment;
    const reason = NEEDS_LOOK.has(r.status) && r.reason ? ` _(${r.reason})_` : '';
    return `• ${formatTime(a.timeSlot)} · ${a.clientName} · ${formatPhone(a.clientPhone)}${reason}`;
  };
  const check = rows.filter((r) => NEEDS_LOOK.has(r.status));
  const ok = rows.filter((r) => !NEEDS_LOOK.has(r.status));
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const blocks = [
    title,
    `${count(rows.length, 'cita', 'citas')}: ${count(ok.length, 'confirmada', 'confirmadas')}, ${count(check.length, 'por revisar', 'por revisar')}`,
  ];
  if (check.length) blocks.push(`⚠️ *POR REVISAR*\n${check.map(line).join('\n')}`);
  if (ok.length) blocks.push(`✅ *CONFIRMADAS*\n${ok.map(line).join('\n')}`);
  blocks.push(`Toca un número para abrir su chat.${appUrl ? `\nTu agenda: ${appUrl}/admin/citas` : ''}`);
  return blocks.join('\n\n');
}

/** The salon's own number (chat with itself): the linked WhatsApp, else the business phone. */
async function selfNumber(settings) {
  try {
    const info = await instanceInfo({ timeoutMs: 2_500 });
    if (info?.number) return info.number;
  } catch (error) {
    console.error('[agenda] could not read the linked number', error?.message);
  }
  return settings.phone || '';
}

/**
 * The 6:00 job: reconfirmation states for today, then «Agenda de hoy» to the salon's own chat.
 * Safe to call again: the agenda goes out once per day (key agenda:<date>).
 * @param {{ startedAt?: number }} [options]
 */
export async function runAgendaJob({ startedAt = currentInstant().getTime() } = {}) {
  const deadline = startedAt + RUN_DEADLINE_MS;
  if (!whatsappConfigured()) return { ok: true, skipped: 'not_configured' };
  const settings = await getSettingsDoc();
  const prefs = notificationPrefs(settings);
  if (!prefs.whatsappEnabled || !prefs.dailyAgenda) return { ok: true, skipped: 'disabled' };
  const { date } = businessNow(settings);
  const key = `agenda:${date}`;

  const already = await Notification.findOne({ key }, { status: 1, uncertain: 1 }).lean();
  if (already && (already.status === 'sent' || already.status === 'sending' || already.uncertain)) {
    return { ok: true, skipped: 'already_sent', date };
  }

  const rows = await reconfirmDay({ date, deadline });
  const text = agendaText({ date, rows, appUrl: env().appUrl });
  const phone = await selfNumber(settings);
  const summary = {
    date,
    appointments: rows.length,
    confirmed: rows.filter((r) => r.status === 'confirmed').length,
    toCheck: rows.filter((r) => NEEDS_LOOK.has(r.status)).length,
  };
  if (!/^\d{8,15}$/.test(phone)) return { ok: false, error: 'no_self_number', ...summary };

  let id = already?._id;
  if (id) {
    await Notification.updateOne({ _id: id }, { $set: { text, phone, expiresAt: new Date(currentInstant().getTime() + 6 * HOUR_MS) } });
  } else {
    try {
      ({ _id: id } = await Notification.create({
        key,
        kind: 'agenda',
        clientName: 'Agenda de hoy',
        phone,
        text,
        bySalon: true,
        expiresAt: new Date(currentInstant().getTime() + 6 * HOUR_MS),
      }));
    } catch (error) {
      if (!isDuplicateKey(error, 'key')) throw error;
      return { ok: true, skipped: 'already_sent', ...summary };
    }
  }
  const outcome = await deliverNotification(id, { deadline });
  return { ok: outcome === 'sent' || outcome === 'skipped', outcome, ...summary };
}

// ---------- panel ----------

/** «Ya confirmó» / back to «por revisar» from the panel. The 6:00 job never overwrites it. */
export async function setReconfirmation(appointmentId, status) {
  const reconfirmation = { status, reason: status === 'confirmed' ? '' : 'marcada por ti', by: 'salon', decidedAt: currentInstant() };
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointmentId, kind: { $ne: 'block' } },
    { $set: { reconfirmation } },
    { returnDocument: 'after', projection: { reconfirmation: 1 }, lean: true },
  );
  return updated;
}
