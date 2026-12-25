// Small helpers for the raffles section (pure, no React).

import { formatDateShort, formatDayMonth, pluralize } from '@shared/format.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { firstNameOf } from '@/components/admin/clients/clientUtils';

export const PHASE_TONES = { scheduled: 'info', open: 'brand', ready: 'accent', drawn: 'success', cancelled: 'neutral' };

export const ENTRY_MODE_LABELS = {
  visits: 'Una oportunidad por visita',
  client: 'Una oportunidad por clienta',
};

/** «1 dic – 24 dic 2026», with both years when they differ, or one day only. */
export function rangeLabel({ startDate, endDate }) {
  if (startDate === endDate) return formatDateShort(startDate);
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return `${sameYear ? formatDayMonth(startDate) : formatDateShort(startDate)} – ${formatDateShort(endDate)}`;
}

export const activeWinners = (raffle) => raffle.winners.filter((w) => !w.replacedAt);

export function participantsLabel(raffle) {
  const people = pluralize(raffle.participants, 'participante', 'participantes');
  return raffle.entryMode === 'visits' ? `${people} · ${pluralize(raffle.chances, 'oportunidad', 'oportunidades')}` : people;
}

/** The salon writes to her by hand: the panel only opens the chat with the text ready. */
export function winnerHref(winner, raffle, businessName) {
  const name = firstNameOf(winner.name);
  return whatsappLink(winner.phone, `¡Hola${name ? ` ${name}` : ''}! Te escribimos de ${businessName}. Ganaste en «${raffle.title}». Tu premio: ${raffle.prize}.`);
}
