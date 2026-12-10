// Pure helpers for the Análisis page: labels, percentages and trend texts.

import { formatDayMonth, formatTime } from '@shared/format.js';

export const RANGE_OPTIONS = Object.freeze([
  { value: '30d', label: '30 días', previous: 'los 30 días anteriores' },
  { value: '90d', label: '90 días', previous: 'los 90 días anteriores' },
  { value: '365d', label: '12 meses', previous: 'los 12 meses anteriores' },
]);

export function rangeOption(range) {
  return RANGE_OPTIONS.find((o) => o.value === range) || RANGE_OPTIONS[0];
}

/** 0.457 -> «46 %»; null -> «—». */
export function percent(share) {
  if (share === null || share === undefined) return '—';
  return `${Math.round(share * 100)} %`;
}

/** «18 oct – 16 nov». */
export function periodText(period) {
  if (!period) return '';
  return `${formatDayMonth(period.from)} – ${formatDayMonth(period.to)}`;
}

/** 9 -> «9 a. m.» (short hour label for the chart axis). */
export function hourLabel(hour) {
  return formatTime(`${String(hour).padStart(2, '0')}:00`).replace(':00', '');
}

/**
 * Trend of a count against the previous period. `change` is relative (0.25 = +25 %).
 * @returns {{ text: string, direction: 'up'|'down'|'flat'|null }}
 */
export function countTrend(change) {
  if (change === null || change === undefined) return { text: 'Sin datos previos', direction: null };
  const pct = Math.round(change * 100);
  if (pct === 0) return { text: 'Igual que antes', direction: 'flat' };
  return { text: `${pct > 0 ? '+' : ''}${pct} % vs. antes`, direction: pct > 0 ? 'up' : 'down' };
}

/** Trend of a share in points (0.05 = 5 points). */
export function pointsTrend(diff) {
  if (diff === null || diff === undefined) return { text: 'Sin datos previos', direction: null };
  const points = Math.round(diff * 100);
  if (points === 0) return { text: 'Igual que antes', direction: 'flat' };
  return { text: `${points > 0 ? '+' : ''}${points} pts vs. antes`, direction: points > 0 ? 'up' : 'down' };
}

export const PRIORITY_LABELS = Object.freeze({ alta: 'Prioridad alta', media: 'Prioridad media', baja: 'Prioridad baja' });
export const PRIORITY_TONES = Object.freeze({ alta: 'danger', media: 'warning', baja: 'info' });

/** «16 nov 2026, 10:32 a. m.»: when the AI analysis was made, in the salon's time zone. */
export function generatedText(iso, timeZone) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }
}
