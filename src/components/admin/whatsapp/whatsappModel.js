// Labels, tones and small helpers shared by the WhatsApp section of the panel.

import { BellRing, CalendarCheck, CalendarClock, CalendarX2, ClipboardList, FlaskConical } from 'lucide-react';
import { formatInstant } from '@/components/admin/appointments/appointmentUtils';

/** Connection state from the API -> badge. */
const CONNECTION = {
  open: { label: 'Conectado', tone: 'success' },
  connecting: { label: 'Conectando', tone: 'warning' },
  close: { label: 'Desconectado', tone: 'danger' },
  missing: { label: 'Desconectado', tone: 'danger' },
  unknown: { label: 'Desconectado', tone: 'danger' },
  not_configured: { label: 'Sin configurar', tone: 'neutral' },
};

/** 'open' | 'connecting' | 'close' | 'missing' | 'unknown' | 'not_configured' */
export function connectionState(configured, connection) {
  if (!configured) return 'not_configured';
  return CONNECTION[connection?.state] ? connection.state : 'unknown';
}

export function connectionBadge(state) {
  return CONNECTION[state] || CONNECTION.unknown;
}

export const KIND_LABELS = {
  confirmation: 'Confirmación',
  reminder: 'Recordatorio',
  rescheduled: 'Reagendada',
  cancelled: 'Cancelada',
  test: 'Prueba',
  agenda: 'Agenda de hoy',
};

export const KIND_ICONS = {
  confirmation: CalendarCheck,
  reminder: BellRing,
  rescheduled: CalendarClock,
  cancelled: CalendarX2,
  test: FlaskConical,
  agenda: ClipboardList,
};

export const MESSAGE_STATUS = {
  sent: { label: 'Enviado', tone: 'success' },
  pending: { label: 'Pendiente', tone: 'info' },
  sending: { label: 'Enviando', tone: 'accent' },
  failed: { label: 'Falló', tone: 'danger' },
  skipped: { label: 'Omitido', tone: 'neutral' },
};

/** A failed send that may have arrived anyway (timeout): check the chat before «Reintentar». */
export const UNCERTAIN_STATUS = { label: 'Sin confirmar', tone: 'warning' };

/** Never went out and its moment passed (e.g. the appointment already started). */
export const EXPIRED_STATUS = { label: 'Venció', tone: 'neutral' };

/** Only data-URL images from the API are rendered as the QR. */
export function safeQr(value) {
  return typeof value === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null;
}

/** «ABCD1234» -> «ABCD-1234» (pairing codes are read aloud / typed by hand). */
export function formatPairingCode(code) {
  const clean = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return clean;
}

const relative = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });

function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** «Hace un momento», «Hace 5 minutos», «Hace 2 horas»; older than a day: the salon's date and time. */
export function timeAgo(value, timezone, now = Date.now()) {
  if (!value) return '';
  const instant = new Date(value).getTime();
  if (Number.isNaN(instant)) return '';
  const minutes = Math.round((instant - now) / 60000);
  if (Math.abs(minutes) < 1) return 'Hace un momento';
  if (Math.abs(minutes) < 60) return capitalize(relative.format(minutes, 'minute'));
  if (Math.abs(minutes) < 24 * 60) return capitalize(relative.format(Math.round(minutes / 60), 'hour'));
  return formatInstant(value, timezone);
}

/** m:ss for the QR countdown. */
export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
