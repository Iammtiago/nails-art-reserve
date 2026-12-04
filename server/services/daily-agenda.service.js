// Morning e-mail with the day's appointments, sent by Vercel Cron (see vercel.json).
// It lists what is booked at the moment it runs, first appointment first.

import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { formatDateLong, formatDayMonth, formatDuration, formatTime, formatTimeRange, pluralize } from '../../shared/format.js';
import { formatPhone } from '../../shared/phone.js';
import { env } from '../config/env.js';
import { AppError, isDuplicateKey } from '../lib/errors.js';
import { mailConfigured, sendMail } from '../lib/mailer.js';
import { Appointment, Client, DigestLog } from '../models/index.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const KIND = 'daily-agenda';

function visitsNote(client) {
  const visits = client?.completedAppointments || 0;
  if (!visits) return 'Clienta nueva: primera visita';
  return `Ha venido ${pluralize(visits, 'vez', 'veces')}${client.lastVisitDate ? ` (última: ${formatDayMonth(client.lastVisitDate)})` : ''}`;
}

/** Confirmed appointments and time blocks of `date`, ordered by start time, with small extras. */
export async function buildDailyAgenda(date) {
  const rows = await Appointment.find(
    { date, status: { $ne: APPOINTMENT_STATUS.CANCELLED } },
    { qrDataUrl: 0, occupiedTicks: 0, __v: 0 },
  )
    .sort({ timeSlot: 1, _id: 1 })
    .lean();

  const bookings = rows.filter((a) => a.kind !== 'block');
  const blocks = rows.filter((a) => a.kind === 'block');
  const clients = await Client.find({ phone: { $in: bookings.map((a) => a.clientPhone) } }, { phone: 1, completedAppointments: 1, lastVisitDate: 1 }).lean();
  const byPhone = new Map(clients.map((c) => [c.phone, c]));

  const items = bookings.map((a) => {
    const extras = [visitsNote(byPhone.get(a.clientPhone))];
    extras.push(a.source === 'admin' ? 'Agendada por ti desde el panel' : 'Reservó por la página');
    if (a.rescheduledAt && a.previousDate) {
      extras.push(`Reagendada (antes: ${formatDayMonth(a.previousDate)}, ${formatTime(a.previousTimeSlot)})`);
    }
    if (a.status === APPOINTMENT_STATUS.COMPLETED) extras.push('Ya marcada como atendida');
    return {
      time: formatTimeRange(a.timeSlot, a.endTime),
      clientName: a.clientName,
      phone: a.clientPhone ? formatPhone(a.clientPhone) : '',
      serviceName: a.serviceName,
      duration: formatDuration(a.durationMinutes),
      code: a.bookingCode,
      extras,
    };
  });

  return {
    items,
    blocks: blocks.map((b) => ({ time: formatTimeRange(b.timeSlot, b.endTime), reason: b.clientName })),
    totalMinutes: bookings.reduce((sum, a) => sum + a.durationMinutes, 0),
  };
}

const escapeHtml = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Subject, plain text and HTML of the e-mail. */
export function renderDailyAgendaEmail({ businessName, date, agenda, generatedAt, panelUrl }) {
  const day = formatDateLong(date);
  const count = agenda.items.length;
  const subject = count
    ? `${businessName} · Tus citas de hoy (${day}): ${pluralize(count, 'cita', 'citas')}`
    : `${businessName} · Hoy (${day}) no tienes citas por ahora`;
  const summary = count
    ? `Hoy tienes ${pluralize(count, 'cita', 'citas')} (${formatDuration(agenda.totalMinutes)} de trabajo). La primera es a las ${agenda.items[0].time.split(' – ')[0]}.`
    : 'Por ahora no hay citas agendadas para hoy. Si alguien reserva más tarde, la verás en el panel.';
  const asOf = `Lista al momento del envío (${generatedAt}). Lo que se reserve después lo verás en el panel.`;

  const text = [
    `¡Buenos días! Esta es tu agenda de hoy, ${day}.`,
    '',
    summary,
    '',
    ...agenda.items.flatMap((item, i) => [
      `${i + 1}. ${item.time} · ${item.clientName}`,
      `   Servicio: ${item.serviceName} (${item.duration})`,
      item.phone ? `   Teléfono: ${item.phone}` : null,
      `   Código: ${item.code}`,
      ...item.extras.map((e) => `   · ${e}`),
      '',
    ].filter((line) => line !== null)),
    ...(agenda.blocks.length ? ['Horarios que ocupaste para ti:', ...agenda.blocks.map((b) => `   · ${b.time} · ${b.reason}`), ''] : []),
    asOf,
    panelUrl ? `Panel: ${panelUrl}` : '',
  ].join('\n');

  const rows = agenda.items
    .map(
      (item, i) => `
      <tr>
        <td style="padding:14px 16px;border-top:1px solid #e7d4fa;vertical-align:top;width:120px">
          <div style="font-size:12px;color:#746184">#${i + 1}</div>
          <div style="font-size:16px;font-weight:700;color:#8e3fc7">${escapeHtml(item.time)}</div>
        </td>
        <td style="padding:14px 16px;border-top:1px solid #e7d4fa;vertical-align:top">
          <div style="font-size:16px;font-weight:700;color:#2a0f40">${escapeHtml(item.clientName)}</div>
          <div style="font-size:14px;color:#2a0f40;margin-top:2px">${escapeHtml(item.serviceName)} · ${escapeHtml(item.duration)}</div>
          <div style="font-size:13px;color:#57416a;margin-top:6px">${item.phone ? `Tel. ${escapeHtml(item.phone)} · ` : ''}Código <b style="letter-spacing:2px">${escapeHtml(item.code)}</b></div>
          <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;color:#57416a">${item.extras.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
        </td>
      </tr>`,
    )
    .join('');

  const blocksHtml = agenda.blocks.length
    ? `<p style="margin:20px 0 6px;font-size:14px;font-weight:700;color:#2a0f40">Horarios que ocupaste para ti</p>
       <ul style="margin:0;padding-left:18px;font-size:14px;color:#57416a">${agenda.blocks.map((b) => `<li>${escapeHtml(b.time)} · ${escapeHtml(b.reason)}</li>`).join('')}</ul>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="es"><body style="margin:0;background:#f8f2fe;font-family:Arial,Helvetica,sans-serif;color:#2a0f40">
  <div style="max-width:600px;margin:0 auto;padding:24px 16px">
    <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8e3fc7">${escapeHtml(businessName)} · Agenda del día</p>
    <h1 style="margin:6px 0 4px;font-size:24px;color:#4b1c71">¡Buenos días! ☀️</h1>
    <p style="margin:0 0 4px;font-size:18px;font-weight:700;color:#8e3fc7">${escapeHtml(day)}</p>
    <p style="margin:0 0 16px;font-size:15px">${escapeHtml(summary)}</p>
    ${count ? `<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;background:#ffffff;border-radius:16px;overflow:hidden">${rows}</table>` : ''}
    ${blocksHtml}
    <p style="margin:20px 0 0;font-size:12px;color:#746184">${escapeHtml(asOf)}</p>
    ${panelUrl ? `<p style="margin:16px 0 0"><a href="${escapeHtml(panelUrl)}" style="display:inline-block;background:#4b1c71;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:12px">Abrir el panel</a></p>` : ''}
  </div>
</body></html>`;

  return { subject, text, html };
}

function formatClock(now) {
  const h = Math.floor(now.minutes / 60);
  const m = String(now.minutes % 60).padStart(2, '0');
  return formatTime(`${String(h).padStart(2, '0')}:${m}`);
}

/**
 * Sends today's agenda once per day. `force` sends again (manual test from the cron URL).
 * Returns what happened, never the addresses' contents.
 */
export async function sendDailyAgenda({ force = false } = {}) {
  const { dailyAgendaTo, appUrl } = env();
  if (!dailyAgendaTo.length) throw new AppError(503, 'Falta DAILY_AGENDA_TO.', { code: 'MAIL_NOT_CONFIGURED' });
  if (!mailConfigured()) throw new AppError(503, 'El correo no está configurado.', { code: 'MAIL_NOT_CONFIGURED' });

  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const date = now.date;

  if (force) await DigestLog.deleteOne({ kind: KIND, date });
  try {
    await DigestLog.create({ kind: KIND, date, recipients: dailyAgendaTo });
  } catch (error) {
    if (isDuplicateKey(error)) return { sent: false, reason: 'already_sent', date };
    throw error;
  }

  try {
    const agenda = await buildDailyAgenda(date);
    const email = renderDailyAgendaEmail({
      businessName: settings.businessName || 'Nails Art',
      date,
      agenda,
      generatedAt: formatClock(now),
      panelUrl: appUrl ? `${appUrl}/admin/citas` : '',
    });
    await sendMail({ to: dailyAgendaTo.join(', '), ...email });
    await DigestLog.updateOne({ kind: KIND, date }, { $set: { status: 'sent', sentAt: new Date(), appointments: agenda.items.length } });
    return { sent: true, date, appointments: agenda.items.length };
  } catch (error) {
    // Free the day so the next run (or a manual one) can try again.
    await DigestLog.deleteOne({ kind: KIND, date, status: 'sending' });
    throw error;
  }
}
