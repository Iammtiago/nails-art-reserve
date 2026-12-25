// Small helpers for the loyalty section (pure, no React).

import { formatDateShort, formatTime, pluralize } from '@shared/format.js';
import { nowInTimezone } from '@shared/time.js';

export const signed = (n) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

/** «¡Lista para su regalo!» / «Le faltan 3 pinturas». */
export function cardStatus(card) {
  if (card.canRedeem) return '¡Lista para su regalo!';
  return card.missing === 1 ? 'Le falta 1 pintura' : `Le faltan ${card.missing} pinturas`;
}

export function moveTitle(move) {
  if (move.kind === 'redeem') return move.reason ? `Regalo entregado: ${move.reason}` : 'Regalo entregado';
  if (move.kind === 'undo') return 'Entrega deshecha';
  return `Ajuste a mano: ${move.reason}`;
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
  return view === 'ready' ? `${pluralize(data.total, 'tarjeta llena', 'tarjetas llenas')}` : `${pluralize(data.total, 'clienta', 'clientas')} · primero las más llenas`;
}
