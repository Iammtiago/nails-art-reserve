// Loyalty card (beta, panel only). The balance is never stored: it is what her activity earns
// (attended visits, quick returns and recommended clients, counted live) plus the card's own
// moves. Nothing here messages a client: the panel shares the golden ticket by hand.

import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { LOYALTY_LIMITS, cardOf, cleanGoldCode, earnedBottles, isLoyaltyDemo, loyaltyRules, referralGifts, ticketExpiry, ticketPhase } from '../../shared/loyalty.js';
import { escapeRegex } from '../../shared/search.js';
import { addDays, diffDays } from '../../shared/time.js';
import { generateGoldCode } from '../lib/booking-code.js';
import { currentInstant } from '../lib/clock.js';
import { conflict, isDuplicateKey, notFound, unprocessable } from '../lib/errors.js';
import { Appointment, Client, LoyaltyMove, Settings } from '../models/index.js';
import { clientSearchFilter } from './client.service.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const MOVES_SHOWN = 50;
const CODE_TRIES = 5;

/** `to` is never after today: one marked as attended on a future day is a mistake. */
const attended = ({ from = '', to }) => ({ status: APPOINTMENT_STATUS.COMPLETED, kind: { $ne: 'block' }, date: { $gte: from, $lte: to } });

/** Attended visits per phone between two days (both included): Map(phone -> visits). */
export async function visitsByPhone(range) {
  const rows = await Appointment.aggregate([{ $match: attended(range) }, { $group: { _id: '$clientPhone', visits: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [r._id, r.visits]));
}

async function context() {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const demo = isLoyaltyDemo(settings.loyaltyStartsOn, now.date);
  return { rules: loyaltyRules(settings.loyalty), now, demo, from: demo ? '' : settings.loyaltyStartsOn };
}

/** Demo and real recommendations never mix: each one has its own field. */
const referrerField = (demo) => (demo ? 'demoReferredBy' : 'referredBy');

/** 'came' once she has a visit; 'before' if she was already a client when the program started (she never counts). */
function referralStatus(dates, from) {
  if (!dates.length) return 'pending';
  return dates.some((d) => d < from) ? 'before' : 'came';
}

const isCancelled = (move) => move.ticket?.status === 'cancelled';

/** `spent`: recommended clients already used in gifts. Cancelled tickets cost nothing. */
function sumMoves(moves) {
  const live = moves.filter((m) => !isCancelled(m));
  return { moved: live.reduce((n, m) => n + m.delta, 0), spent: live.reduce((n, m) => n + (m.ticket?.referrals || 0), 0) };
}

function serializeCard(client, { dates, referrals, moved, spent, tickets }, rules) {
  const { total, ...earned } = earnedBottles({ dates, referrals }, rules);
  const card = cardOf(total + moved, rules);
  const { gifts, toward } = referralGifts(referrals, spent, rules);
  return {
    id: String(client._id),
    name: client.name,
    phone: client.phone,
    lastVisitDate: client.lastVisitDate,
    ...card,
    earned,
    referralGifts: gifts,
    referralToward: toward,
    hasPrize: card.options.length > 0 || gifts > 0,
    // Golden tickets she can still use.
    tickets,
  };
}

function serializeTicket(move, client, today) {
  const { ticket } = move;
  return {
    id: String(move._id),
    code: ticket.code,
    clientId: String(move.clientId),
    name: client?.name || 'Clienta eliminada',
    phone: client?.phone || '',
    reward: ticket.reward,
    source: ticket.source,
    bottles: -move.delta,
    referrals: ticket.referrals,
    startsOn: ticket.startsOn,
    expiresOn: ticket.expiresOn,
    phase: ticketPhase(ticket, today),
    daysLeft: Math.max(0, diffDays(today, ticket.expiresOn)),
    closedAt: ticket.closedAt || null,
    closedBy: ticket.closedBy || '',
    createdAt: move.createdAt,
    by: move.by,
    demo: Boolean(move.demo),
  };
}

/** Every client with her card, the fullest first. */
export async function listCards({ q, view, page, limit }) {
  const { rules, now, demo, from } = await context();
  const referrer = referrerField(demo);
  const live = { $ne: ['$ticket.status', 'cancelled'] };
  const [visits, moves, clients, matching] = await Promise.all([
    Appointment.aggregate([{ $match: attended({ to: now.date }) }, { $group: { _id: '$clientPhone', dates: { $push: '$date' } } }]),
    LoyaltyMove.aggregate([
      { $match: { demo } },
      {
        $group: {
          _id: '$clientId',
          moved: { $sum: { $cond: [live, '$delta', 0] } },
          spent: { $sum: { $cond: [live, { $ifNull: ['$ticket.referrals', 0] }, 0] } },
          tickets: { $sum: { $cond: [{ $and: [{ $eq: ['$ticket.status', 'active'] }, { $gte: ['$ticket.expiresOn', now.date] }] }, 1, 0] } },
        },
      },
    ]),
    Client.find({}, { name: 1, phone: 1, lastVisitDate: 1, [referrer]: 1 }).lean(),
    (q || '').trim() ? Client.distinct('_id', clientSearchFilter(q)) : null,
  ]);
  const datesOf = new Map(visits.map((v) => [v._id, v.dates]));
  const movesOf = new Map(moves.map((m) => [String(m._id), m]));
  const referralsOf = new Map();
  for (const c of clients) {
    const friend = String(c[referrer] || '');
    if (friend && referralStatus(datesOf.get(c.phone) || [], from) === 'came') referralsOf.set(friend, (referralsOf.get(friend) || 0) + 1);
  }
  const cards = clients.map((c) => {
    const { moved = 0, spent = 0, tickets = 0 } = movesOf.get(String(c._id)) || {};
    return serializeCard(c, { dates: (datesOf.get(c.phone) || []).filter((d) => d >= from), referrals: referralsOf.get(String(c._id)) || 0, moved, spent, tickets }, rules);
  });

  const found = matching ? new Set(matching.map(String)) : null;
  const shown = cards
    .filter((c) => (!found || found.has(c.id)) && (view !== 'ready' || c.hasPrize))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'es') || (a.id < b.id ? -1 : 1));

  return {
    items: shown.slice((page - 1) * limit, page * limit),
    total: shown.length,
    page,
    limit,
    pages: Math.max(1, Math.ceil(shown.length / limit)),
    summary: { clients: cards.length, active: cards.filter((c) => c.balance > 0).length, ready: cards.filter((c) => c.hasPrize).length },
    rules,
    now,
    demo,
  };
}

async function loadCard(id) {
  const client = await Client.findById(id).lean();
  if (!client) throw notFound('Esa clienta ya no existe.', 'CLIENT_NOT_FOUND');
  const { rules, now, demo, from } = await context();
  const [visits, allMoves, recommended] = await Promise.all([
    Appointment.find({ ...attended({ from, to: now.date }), clientPhone: client.phone }, { date: 1 }).lean(),
    LoyaltyMove.find({ clientId: client._id }).sort({ seq: -1 }).lean(),
    Client.find({ [referrerField(demo)]: client._id }, { name: 1, phone: 1 }).sort({ name: 1 }).lean(),
  ]);
  const theirs = recommended.length ? await Appointment.find({ ...attended({ to: now.date }), clientPhone: { $in: recommended.map((c) => c.phone) } }, { date: 1, clientPhone: 1 }).lean() : [];
  const referrals = recommended.map((c) => ({
    clientId: String(c._id),
    name: c.name,
    phone: c.phone,
    status: referralStatus(theirs.filter((v) => v.clientPhone === c.phone).map((v) => v.date), from),
  }));
  const came = referrals.filter((r) => r.status === 'came').length;
  const moves = allMoves.filter((m) => m.demo === demo);
  const tickets = moves.filter((m) => m.ticket?.status === 'active' && m.ticket.expiresOn >= now.date).length;
  const card = serializeCard(client, { dates: visits.map((v) => v.date), referrals: came, tickets, ...sumMoves(moves) }, rules);
  // `seq` numbers the demo and the real moves together.
  return { client, card, moves, lastSeq: allMoves[0]?.seq || 0, referrals, rules, now, demo };
}

/** One client's card, who she recommended and its latest moves (newest first). */
export async function getCard(id) {
  const { client, card, moves, referrals, rules, now, demo } = await loadCard(id);
  return {
    card,
    referrals,
    moves: moves.slice(0, MOVES_SHOWN).map((m) => ({
      id: String(m._id),
      kind: m.kind,
      delta: m.delta,
      reason: m.reason,
      by: m.by,
      createdAt: m.createdAt,
      ticket: m.ticket ? serializeTicket(m, client, now.date) : null,
    })),
    rules,
    now,
    demo,
  };
}

/** Adds the next move. Two at once compute the same `seq`: the second one gets a 409. */
async function addMove({ client, lastSeq, demo }, data) {
  try {
    return await LoyaltyMove.create({ clientId: client._id, seq: lastSeq + 1, demo, ...data });
  } catch (error) {
    if (isDuplicateKey(error, 'seq')) throw conflict('Esta tarjeta cambió mientras la usabas. Revísala e intenta de nuevo.', 'CARD_CHANGED');
    throw error;
  }
}

/**
 * Turns a prize into a golden ticket. From the card it costs its bottles (the rest stay); from the
 * recommended clients it uses `referralEvery` of them and no bottles.
 */
export async function issueTicket(id, { source, at, startsOn }, admin) {
  const loaded = await loadCard(id);
  const { card, rules, now } = loaded;
  const start = startsOn || now.date;
  if (start < now.date) throw unprocessable('El ticket no puede empezar antes de hoy.', 'BAD_START', [{ path: 'startsOn', message: 'Elige hoy o un día posterior.' }]);
  if (start > addDays(now.date, LOYALTY_LIMITS.startAheadDays)) {
    throw unprocessable('Ese inicio está muy lejos.', 'BAD_START', [{ path: 'startsOn', message: `Máximo ${LOYALTY_LIMITS.startAheadDays} días adelante.` }]);
  }

  let prize;
  if (source === 'card') {
    const option = rules.prizes.find((p) => p.at === at);
    if (!option) throw conflict('Ese premio ya no está en las reglas. Vuelve a abrir la tarjeta.', 'PRIZE_CHANGED');
    if (card.balance < at) throw unprocessable('Todavía no tiene pinturas para ese premio.', 'NOT_ENOUGH');
    prize = { delta: -at, reward: option.reward, referrals: 0 };
  } else {
    if (!card.referralGifts) throw unprocessable('Todavía no junta las clientas recomendadas.', 'NOT_ENOUGH');
    prize = { delta: 0, reward: rules.referralReward, referrals: rules.referralEvery };
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      const move = await addMove(loaded, {
        kind: 'ticket',
        delta: prize.delta,
        by: admin.username,
        ticket: { code: generateGoldCode(), source, referrals: prize.referrals, reward: prize.reward, startsOn: start, expiresOn: ticketExpiry(start, rules.ticketMonths) },
      });
      return { ...(await getCard(id)), ticket: serializeTicket(move, loaded.client, now.date) };
    } catch (error) {
      if (!isDuplicateKey(error, 'ticket.code') || attempt >= CODE_TRIES) throw error;
    }
  }
}

/** Fills or empties bottles by hand, with a reason. */
export async function adjustCard(id, { delta, reason }, admin) {
  const loaded = await loadCard(id);
  if (delta < 0 && loaded.card.balance + delta < 0) throw unprocessable('No tiene tantas pinturas para quitar.', 'NOT_ENOUGH');
  await addMove(loaded, { kind: 'adjust', delta, reason, by: admin.username });
  return getCard(id);
}

// ---------- recommended clients ----------

/** `clientId` came because `id` recommended her. It counts once she comes for the first time. */
export async function addReferral(id, clientId) {
  if (String(id) === String(clientId)) throw unprocessable('No puede recomendarse a sí misma.', 'SELF_REFERRAL');
  const field = referrerField((await context()).demo);
  const [referrer, client] = await Promise.all([Client.findById(id).lean(), Client.findById(clientId).lean()]);
  if (!referrer || !client) throw notFound('Esa clienta ya no existe.', 'CLIENT_NOT_FOUND');
  if (String(referrer[field] || '') === String(clientId)) throw conflict(`${client.name} fue quien recomendó a ${referrer.name}.`, 'REFERRAL_LOOP');
  // Written only if nobody has her yet, so two people adding her at once give one bottle.
  const { modifiedCount } = await Client.updateOne({ _id: client._id, [field]: { $exists: false } }, { $set: { [field]: referrer._id } });
  if (!modifiedCount) {
    const fresh = await Client.findById(clientId, { [field]: 1 }).lean();
    if (String(fresh?.[field] || '') !== String(id)) {
      const other = await Client.findById(fresh?.[field], { name: 1 }).lean();
      throw conflict(`A ${client.name} ya la recomendó ${other?.name || 'otra clienta'}.`, 'ALREADY_REFERRED');
    }
  }
  return getCard(id);
}

export async function removeReferral(id, clientId) {
  const field = referrerField((await context()).demo);
  await Client.updateOne({ _id: clientId, [field]: id }, { $unset: { [field]: 1 } });
  return getCard(id);
}

// ---------- golden tickets ----------

const VIEWS = {
  all: () => ({}),
  active: (today) => ({ 'ticket.status': 'active', 'ticket.expiresOn': { $gte: today } }),
  expired: (today) => ({ 'ticket.status': 'active', 'ticket.expiresOn': { $lt: today } }),
  used: () => ({ 'ticket.status': 'used' }),
};

/** Golden tickets, newest first; the active ones by the soonest to expire. */
export async function listTickets({ q, view, page, limit }) {
  const { now, demo } = await context();
  const base = { kind: 'ticket', demo };
  const query = (q || '').trim();
  if (query) {
    const code = cleanGoldCode(query);
    base.$or = [{ clientId: { $in: await Client.distinct('_id', clientSearchFilter(query)) } }];
    if (code) base.$or.push({ 'ticket.code': { $regex: `^${escapeRegex(code)}` } });
  }
  const filter = { ...base, ...VIEWS[view](now.date) };
  const count = (name) => LoyaltyMove.countDocuments({ kind: 'ticket', demo, ...VIEWS[name](now.date) });
  const [rows, total, active, used, expired] = await Promise.all([
    LoyaltyMove.find(filter)
      .sort(view === 'active' ? { 'ticket.expiresOn': 1, _id: 1 } : { createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    LoyaltyMove.countDocuments(filter),
    count('active'),
    count('used'),
    count('expired'),
  ]);
  const clients = await Client.find({ _id: { $in: rows.map((r) => r.clientId) } }, { name: 1, phone: 1 }).lean();
  const byId = new Map(clients.map((c) => [String(c._id), c]));
  return {
    items: rows.map((r) => serializeTicket(r, byId.get(String(r.clientId)), now.date)),
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
    summary: { active, used, expired },
    now,
  };
}

const TICKET_NOT_FOUND = ['No encontramos ese ticket dorado.', 'TICKET_NOT_FOUND'];

async function ticketResponse(move) {
  if (!move) throw notFound(...TICKET_NOT_FOUND);
  const { now } = await context();
  const client = await Client.findById(move.clientId, { name: 1, phone: 1 }).lean();
  return { ticket: serializeTicket(move, client, now.date), now };
}

export async function getTicket(code) {
  const { demo } = await context();
  return ticketResponse(await LoyaltyMove.findOne({ 'ticket.code': code, demo }).lean());
}

/** Changes the ticket only if it is still as `filter` says; undefined otherwise. */
async function changeTicket(code, filter, update) {
  const { demo } = await context();
  return LoyaltyMove.findOneAndUpdate({ 'ticket.code': code, demo, ...filter }, update, { returnDocument: 'after', lean: true });
}

const closed = (status, admin) => ({ $set: { 'ticket.status': status, 'ticket.closedAt': currentInstant(), 'ticket.closedBy': admin.username } });
const REOPEN = { $set: { 'ticket.status': 'active' }, $unset: { 'ticket.closedAt': 1, 'ticket.closedBy': 1 } };

/** She used it at the salon (once, inside its dates), or it was marked by mistake. */
export async function setTicketUsed(code, used, admin) {
  const { now } = await context();
  const inDates = { 'ticket.startsOn': { $lte: now.date }, 'ticket.expiresOn': { $gte: now.date } };
  const saved = used
    ? await changeTicket(code, { 'ticket.status': 'active', ...inDates }, closed('used', admin))
    : await changeTicket(code, { 'ticket.status': 'used' }, REOPEN);
  if (saved) return ticketResponse(saved);

  const { ticket } = await getTicket(code);
  if (!used) throw conflict('Ese ticket no está marcado como usado.', 'TICKET_NOT_USED');
  if (ticket.phase === 'scheduled') throw unprocessable('Ese ticket todavía no empieza.', 'TICKET_NOT_STARTED');
  if (ticket.phase === 'expired') throw unprocessable('Ese ticket ya venció.', 'TICKET_EXPIRED');
  throw conflict(ticket.phase === 'used' ? 'Ese ticket ya se usó.' : 'Ese ticket está anulado.', 'TICKET_CLOSED');
}

/** Cancels an unused ticket (expired or not): what it cost goes back to her card. */
export async function cancelTicket(code, admin) {
  const saved = await changeTicket(code, { 'ticket.status': 'active' }, closed('cancelled', admin));
  if (saved) return ticketResponse(saved);
  const { ticket } = await getTicket(code);
  throw conflict(ticket.phase === 'used' ? 'Ese ticket ya se usó.' : 'Ese ticket ya está anulado.', 'TICKET_CLOSED');
}

/** Changing the rules recalculates every card at once; tickets already given keep prize, cost and dates. */
export async function updateRules(rules) {
  await getSettingsDoc();
  const doc = await Settings.findOneAndUpdate(
    { key: 'main' },
    { $set: { loyalty: rules } },
    { returnDocument: 'after', runValidators: true, lean: true },
  );
  return loyaltyRules(doc.loyalty);
}
