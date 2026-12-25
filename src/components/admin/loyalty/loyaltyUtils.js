// Small helpers for the loyalty section (pure, no React).

import { formatDateNumeric, formatDateShort, formatTime, pluralize } from '@shared/format.js';
import { nowInTimezone } from '@shared/time.js';

export const signed = (n) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

/** «¡Tarjeta llena!» / «¡Premio disponible!» / «Le faltan 3 pinturas». */
export function cardStatus(card) {
  if (card.full) return '¡Tarjeta llena!';
  if (card.hasPrize) return '¡Premio disponible!';
  return card.missing === 1 ? 'Le falta 1 pintura' : `Le faltan ${card.missing} pinturas`;
}

export function moveTitle(move) {
  return move.ticket ? `Ticket dorado: ${move.ticket.reward}` : `Ajuste a mano: ${move.reason}`;
}

export const TICKET_PHASES = {
  active: { label: 'Activo', tone: 'success' },
  scheduled: { label: 'Aún no empieza', tone: 'info' },
  used: { label: 'Usado', tone: 'brand' },
  expired: { label: 'Vencido', tone: 'warning' },
  cancelled: { label: 'Anulado', tone: 'neutral' },
};

/** «Vence hoy» / «Vence en 5 días» / «Del 24/12/2026 al 24/01/2027». */
export function ticketTiming(ticket) {
  if (ticket.phase === 'active' && ticket.daysLeft <= 7) return ticket.daysLeft ? `Vence en ${pluralize(ticket.daysLeft, 'día', 'días')}` : 'Vence hoy';
  return `Del ${formatDateNumeric(ticket.startsOn)} al ${formatDateNumeric(ticket.expiresOn)}`;
}

/** An instant in the salon's timezone: «21 nov 2026, 2:30 p. m.». */
export function instantLabel(instant, timezone = 'America/Caracas') {
  if (!instant) return '';
  const { date, time } = nowInTimezone(timezone, new Date(instant));
  return `${formatDateShort(date)}, ${formatTime(time)}`;
}

export function boardStatus({ data, loading, pending, q, view }) {
  if (!data) return loading ? 'Cargando tarjetas…' : '';
  if (pending) return 'Buscando…';
  if (q) return data.total ? `${pluralize(data.total, 'coincidencia', 'coincidencias')} para «${q}»` : 'Sin coincidencias.';
  if (!data.total) return '';
  return view === 'ready' ? `${pluralize(data.total, 'clienta', 'clientas')} con premio por entregar` : `${pluralize(data.total, 'clienta', 'clientas')} · primero las más llenas`;
}
