// Loyalty card (beta, panel only). Polish bottles fill with attended visits, quick returns and
// recommended clients; the prizes are claimed as a golden ticket with a first and a last day.
// Pure rules shared by the server and the panel.

import { BOOKING_CODE_ALPHABET } from './constants.js';
import { formatDateNumeric } from './format.js';
import { addMonths, daysInMonth, diffDays } from './time.js';

export const LOYALTY_LIMITS = Object.freeze({
  bottlesMin: 3,
  bottlesMax: 20,
  prizesMax: 4,
  rewardMin: 3,
  rewardMax: 80,
  reasonMin: 3,
  reasonMax: 120,
  adjustMax: 20,
  bonusMax: 3,
  returnDaysMin: 7,
  returnDaysMax: 90,
  referralEveryMax: 20,
  ticketMonthsMax: 12,
  startAheadDays: 90,
});

/**
 * prizes: what she can claim with `at` bottles, ascending; the last one is the full card.
 * since: only visits from this day on count ('' = all of them); bonusSince: same for the quick
 * returns (set to the first day of use by a migration, so old visits do not flood the cards).
 * returnBottles / referralBottles: extra bottles, 0 = off. referralEvery: recommended clients per
 * gift, 0 = off. ticketMonths: how long a golden ticket lasts.
 */
export const DEFAULT_LOYALTY = Object.freeze({
  prizes: Object.freeze([
    Object.freeze({ at: 5, reward: '50% de descuento en tus uñas' }),
    Object.freeze({ at: 10, reward: 'Manicura o pedicura gratis' }),
  ]),
  since: '',
  bonusSince: '',
  returnBottles: 1,
  returnDays: 30,
  referralBottles: 1,
  referralEvery: 4,
  referralReward: 'Manicura gratis',
  ticketMonths: 1,
});

const intIn = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);
const textOr = (value, fallback) => (typeof value === 'string' ? value : fallback);

function validPrizes(prizes) {
  if (!Array.isArray(prizes) || !prizes.length) return null;
  const list = prizes.map((p) => ({ at: p?.at, reward: p?.reward })).sort((a, b) => a.at - b.at);
  const ok = list.every((p, i) => Number.isInteger(p.at) && p.at > 0 && p.reward && p.at !== list[i - 1]?.at);
  const top = list[list.length - 1].at;
  return ok && top >= LOYALTY_LIMITS.bottlesMin && top <= LOYALTY_LIMITS.bottlesMax ? list : null;
}

/** The saved rules with every missing or broken value replaced by its default. */
export function loyaltyRules(saved) {
  const d = DEFAULT_LOYALTY;
  const l = LOYALTY_LIMITS;
  return {
    prizes: validPrizes(saved?.prizes) || d.prizes.map((p) => ({ ...p })),
    since: textOr(saved?.since, d.since),
    bonusSince: textOr(saved?.bonusSince, d.bonusSince),
    returnBottles: intIn(saved?.returnBottles, 0, l.bonusMax, d.returnBottles),
    returnDays: intIn(saved?.returnDays, l.returnDaysMin, l.returnDaysMax, d.returnDays),
    referralBottles: intIn(saved?.referralBottles, 0, l.bonusMax, d.referralBottles),
    referralEvery: intIn(saved?.referralEvery, 0, l.referralEveryMax, d.referralEvery),
    referralReward: textOr(saved?.referralReward, '') || d.referralReward,
    ticketMonths: intIn(saved?.ticketMonths, 1, l.ticketMonthsMax, d.ticketMonths),
  };
}

/** Bottles on a card: the ones the biggest prize asks for. */
export const cardSize = (rules) => rules.prizes[rules.prizes.length - 1].at;

/**
 * Visits that came `returnDays` or less after her previous one (of any date). Two appointments on
 * the same day are one coming, so they never earn the extra by themselves.
 */
export function countReturns(dates, { returnDays, bonusSince }) {
  const days = [...new Set(dates)].sort();
  return days.filter((day, i) => i > 0 && day >= bonusSince && diffDays(days[i - 1], day) <= returnDays).length;
}

/** What her activity fills, by rule. `dates`: her attended visits; `referrals`: recommended clients who came. */
export function earnedBottles({ dates, referrals }, rules) {
  const visits = dates.filter((d) => d >= rules.since).length;
  const returns = rules.returnBottles ? countReturns(dates, rules) : 0;
  return {
    visits,
    returns,
    referrals,
    total: visits + returns * rules.returnBottles + referrals * rules.referralBottles,
  };
}

/**
 * The card as it is shown. `balance` = earned bottles + hand adjustments - claimed tickets. It can
 * go below zero (a visit undone after its prize was claimed): the card shows empty and the debt is
 * paid by the next bottles. `options`: prizes she can claim now, each one costs its bottles.
 */
export function cardOf(balance, rules) {
  const required = cardSize(rules);
  const usable = Math.max(0, balance);
  const filled = Math.min(usable, required);
  return {
    balance,
    required,
    filled,
    missing: required - filled,
    full: usable >= required,
    // Bottles already filled for the next card.
    extra: Math.max(0, usable - required),
    options: rules.prizes.filter((p) => p.at <= usable),
  };
}

/** The other prize: one gift every `referralEvery` recommended clients. `spent`: the ones already used in gifts. */
export function referralGifts(referrals, spent, { referralEvery }) {
  const left = Math.max(0, referrals - spent);
  if (!referralEvery) return { gifts: 0, toward: 0 };
  return { gifts: Math.floor(left / referralEvery), toward: left % referralEvery };
}

// ---------- golden ticket ----------

export const GOLD_CODE_LENGTH = 8;
export const GOLD_CODE_REGEX = new RegExp(`^[${BOOKING_CODE_ALPHABET}]{${GOLD_CODE_LENGTH}}$`);

/** 'ABCDEFGH' -> 'ABCD-EFGH' */
export const formatGoldCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** «abcd-efgh» as typed or scanned -> 'ABCDEFGH' (not validated). */
export const cleanGoldCode = (text) => String(text ?? '').toUpperCase().replace(/[\s-]/g, '');

/** Where the QR of a ticket leads: the panel, with that ticket open. */
export const GOLD_TICKET_PATH = '/admin/fidelidad/tickets';
export const goldTicketUrl = (origin, code) => `${origin}${GOLD_TICKET_PATH}?codigo=${encodeURIComponent(code)}`;

/** Last day it can be used: the same day `months` later (31 Jan + 1 month -> 28 Feb). */
export function ticketExpiry(startsOn, months) {
  const month = addMonths(startsOn, months);
  const day = Math.min(Number(startsOn.slice(8)), daysInMonth(month));
  return `${month.slice(0, 8)}${String(day).padStart(2, '0')}`;
}

/** cancelled | used | scheduled | expired | active, on the civil day `today`. */
export function ticketPhase(ticket, today) {
  if (ticket.status !== 'active') return ticket.status;
  if (today < ticket.startsOn) return 'scheduled';
  return today > ticket.expiresOn ? 'expired' : 'active';
}

/** The text that goes with the image. */
export function goldTicketMessage(ticket, businessName) {
  const first = String(ticket.name || '').trim().split(/\s+/)[0];
  return [
    `¡Hola${first ? ` ${first}` : ''}! 💛 Ganaste un *ticket dorado* en ${businessName}.`,
    `🎁 ${ticket.reward}`,
    `📅 Válido del ${formatDateNumeric(ticket.startsOn)} al ${formatDateNumeric(ticket.expiresOn)}`,
    `🔑 Código: ${formatGoldCode(ticket.code)}`,
    'Reserva tu cita y muéstralo al llegar. ¡Te esperamos!',
  ].join('\n');
}
