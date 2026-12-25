// Loyalty card (beta, panel only). The balance is never stored: it is the attended visits
// (counted live from the appointments) plus the card's own moves. Nothing here messages a client.

import { APPOINTMENT_STATUS } from '../../shared/constants.js';
import { cardOf, loyaltyRules } from '../../shared/loyalty.js';
import { conflict, isDuplicateKey, notFound, unprocessable } from '../lib/errors.js';
import { Appointment, Client, LoyaltyMove, Settings } from '../models/index.js';
import { clientSearchFilter } from './client.service.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const MOVES_SHOWN = 50;

/**
 * Attended visits per phone between two days (both included): Map(phone -> visits).
 * `to` is never after today: one marked as attended on a future day is a mistake.
 */
export async function visitsByPhone({ from = '', to, phone }) {
  const match = { status: APPOINTMENT_STATUS.COMPLETED, kind: { $ne: 'block' }, date: { $gte: from, $lte: to } };
  if (phone) match.clientPhone = phone;
  const rows = await Appointment.aggregate([{ $match: match }, { $group: { _id: '$clientPhone', visits: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [r._id, r.visits]));
}

async function context() {
  const settings = await getSettingsDoc();
  return { rules: loyaltyRules(settings.loyalty), now: businessNow(settings) };
}

function serializeCard(client, visits, moved, rules) {
  return {
    id: String(client._id),
    name: client.name,
    phone: client.phone,
    lastVisitDate: client.lastVisitDate,
    visits,
    ...cardOf(visits + moved, rules),
  };
}

function serializeMove(move, undone) {
  return {
    id: String(move._id),
    kind: move.kind,
    delta: move.delta,
    reason: move.reason,
    by: move.by,
    createdAt: move.createdAt,
    undone: undone.has(String(move._id)),
  };
}

/** Every client with her card, the fullest first. */
export async function listCards({ q, view, page, limit }) {
  const { rules, now } = await context();
  const [visits, moves, clients, matching] = await Promise.all([
    visitsByPhone({ from: rules.since, to: now.date }),
    LoyaltyMove.aggregate([{ $group: { _id: '$clientId', moved: { $sum: '$delta' } } }]),
    Client.find({}, { name: 1, phone: 1, lastVisitDate: 1 }).lean(),
    (q || '').trim() ? Client.distinct('_id', clientSearchFilter(q)) : null,
  ]);
  const moved = new Map(moves.map((m) => [String(m._id), m.moved]));
  const cards = clients.map((c) => serializeCard(c, visits.get(c.phone) || 0, moved.get(String(c._id)) || 0, rules));

  const found = matching ? new Set(matching.map(String)) : null;
  const shown = cards
    .filter((c) => (!found || found.has(c.id)) && (view !== 'ready' || c.canRedeem))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'es') || (a.id < b.id ? -1 : 1));

  return {
    items: shown.slice((page - 1) * limit, page * limit),
    total: shown.length,
    page,
    limit,
    pages: Math.max(1, Math.ceil(shown.length / limit)),
    summary: { clients: cards.length, active: cards.filter((c) => c.balance > 0).length, ready: cards.filter((c) => c.canRedeem).length },
    rules,
    now,
  };
}

async function loadCard(id) {
  const client = await Client.findById(id).lean();
  if (!client) throw notFound('Esa clienta ya no existe.', 'CLIENT_NOT_FOUND');
  const { rules, now } = await context();
  const [visits, moves] = await Promise.all([
    visitsByPhone({ from: rules.since, to: now.date, phone: client.phone }),
    LoyaltyMove.find({ clientId: client._id }).sort({ seq: -1 }).lean(),
  ]);
  const card = serializeCard(client, visits.get(client.phone) || 0, moves.reduce((sum, m) => sum + m.delta, 0), rules);
  return { client, card, moves, rules, now };
}

/** One client's card with its latest moves (newest first). */
export async function getCard(id) {
  const { card, moves, rules, now } = await loadCard(id);
  const undone = new Set(moves.filter((m) => m.undoes).map((m) => String(m.undoes)));
  return { card, moves: moves.slice(0, MOVES_SHOWN).map((m) => serializeMove(m, undone)), rules, now };
}

/** Adds the next move. Two at once compute the same `seq`: the second one gets a 409. */
async function addMove({ client, moves }, data) {
  try {
    await LoyaltyMove.create({ clientId: client._id, seq: (moves[0]?.seq || 0) + 1, ...data });
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('Esta tarjeta cambió mientras la usabas. Revísala e intenta de nuevo.', 'CARD_CHANGED');
    throw error;
  }
  return getCard(client._id);
}

/** She claims her gift: the bottles it costs are emptied and the extra ones stay. */
export async function redeemCard(id, admin) {
  const loaded = await loadCard(id);
  if (!loaded.card.canRedeem) throw unprocessable('Todavía no llena su tarjeta.', 'CARD_NOT_FULL');
  return addMove(loaded, { kind: 'redeem', delta: -loaded.rules.visitsRequired, reason: loaded.rules.reward, by: admin.username });
}

/** Fills or empties bottles by hand, with a reason. */
export async function adjustCard(id, { delta, reason }, admin) {
  const loaded = await loadCard(id);
  if (delta < 0 && loaded.card.balance + delta < 0) throw unprocessable('No tiene tantas pinturas para quitar.', 'NOT_ENOUGH');
  return addMove(loaded, { kind: 'adjust', delta, reason, by: admin.username });
}

/** «Deshacer entrega»: gives back exactly what that claim took, once. */
export async function undoRedeem(id, moveId, admin) {
  const loaded = await loadCard(id);
  const move = loaded.moves.find((m) => String(m._id) === String(moveId) && m.kind === 'redeem');
  if (!move) throw notFound('Esa entrega no existe.', 'MOVE_NOT_FOUND');
  if (loaded.moves.some((m) => String(m.undoes || '') === String(moveId))) throw conflict('Esa entrega ya se deshizo.', 'ALREADY_UNDONE');
  return addMove(loaded, { kind: 'undo', delta: -move.delta, reason: 'Entrega deshecha', undoes: move._id, by: admin.username });
}

/** Changing the rules recalculates every card at once; gifts already claimed keep what they cost. */
export async function updateRules(rules) {
  await getSettingsDoc();
  const doc = await Settings.findOneAndUpdate(
    { key: 'main' },
    { $set: { loyalty: rules } },
    { returnDocument: 'after', runValidators: true, lean: true },
  );
  return loyaltyRules(doc.loyalty);
}
