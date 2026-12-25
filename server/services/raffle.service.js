// Raffles (beta, panel only). Who takes part comes live from the attended visits; when drawn, the
// list is frozen in the raffle, so the result can always be checked. The draw happens here with
// crypto.randomInt, never in the browser, and nothing is sent to any client.

import { randomInt } from 'node:crypto';
import { chancesFor, pickWinners, rafflePhase, RAFFLE_LIMITS } from '../../shared/raffle.js';
import { currentInstant } from '../lib/clock.js';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { Client, Raffle } from '../models/index.js';
import { visitsByPhone } from './loyalty.service.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const LIST_LIMIT = 100;
const CHANGED = 'Este sorteo cambió mientras lo usabas. Vuelve a abrirlo.';
const ids = (list) => new Set((list || []).map(String));

async function today() {
  return businessNow(await getSettingsDoc()).date;
}

/** Clients taking part right now, with their chances (most chances first). */
async function liveEntries(raffle, date) {
  const to = raffle.endDate < date ? raffle.endDate : date;
  const visits = await visitsByPhone({ from: raffle.startDate, to });
  const clients = await Client.find({ $or: [{ phone: { $in: [...visits.keys()] } }, { _id: { $in: raffle.added || [] } }] }, { name: 1, phone: 1 }).lean();
  const added = ids(raffle.added);
  const excluded = ids(raffle.excluded);
  return clients
    .filter((c) => !excluded.has(String(c._id)))
    .map((c) => ({
      clientId: c._id,
      name: c.name,
      phone: c.phone,
      chances: chancesFor(visits.get(c.phone) || 0, raffle.entryMode, added.has(String(c._id))),
    }))
    .sort((a, b) => b.chances - a.chances || a.name.localeCompare(b.name, 'es') || (String(a.clientId) < String(b.clientId) ? -1 : 1));
}

function serialize(raffle, entries, date) {
  return {
    id: String(raffle._id),
    title: raffle.title,
    prize: raffle.prize,
    startDate: raffle.startDate,
    endDate: raffle.endDate,
    entryMode: raffle.entryMode,
    winnersCount: raffle.winnersCount,
    status: raffle.status,
    phase: rafflePhase(raffle, date),
    participants: entries.length,
    chances: entries.reduce((sum, e) => sum + e.chances, 0),
    winners: (raffle.winners || []).map((w) => ({
      clientId: String(w.clientId),
      name: w.name,
      phone: w.phone,
      position: w.position,
      deliveredAt: w.deliveredAt,
      replacedAt: w.replacedAt,
      replacedReason: w.replacedReason,
    })),
    drawnAt: raffle.drawnAt,
    drawnBy: raffle.drawnBy,
    createdAt: raffle.createdAt,
  };
}

const entriesOf = (raffle, date) => (raffle.status === 'drawn' ? raffle.entries : liveEntries(raffle, date));

async function detail(raffle, date) {
  const entries = await entriesOf(raffle, date);
  const added = ids(raffle.added);
  const excludedClients = raffle.status === 'open' && raffle.excluded.length ? await Client.find({ _id: { $in: raffle.excluded } }, { name: 1, phone: 1 }).lean() : [];
  return {
    raffle: serialize(raffle, entries, date),
    entries: entries.map((e) => ({ clientId: String(e.clientId), name: e.name, phone: e.phone, chances: e.chances, added: added.has(String(e.clientId)) })),
    excluded: excludedClients.map((c) => ({ clientId: String(c._id), name: c.name, phone: c.phone })),
    today: date,
  };
}

async function load(id) {
  const raffle = await Raffle.findById(id).lean();
  if (!raffle) throw notFound('Ese sorteo ya no existe.', 'RAFFLE_NOT_FOUND');
  return raffle;
}

async function loadOpen(id) {
  const raffle = await load(id);
  if (raffle.status !== 'open') throw conflict(raffle.status === 'drawn' ? 'Este sorteo ya se hizo.' : 'Este sorteo está cancelado.', 'NOT_OPEN');
  return raffle;
}

/** Writes only over the version that was read. */
async function save(raffle, update, filter = {}) {
  const saved = await Raffle.findOneAndUpdate(
    { _id: raffle._id, version: raffle.version, status: raffle.status, ...filter },
    { ...update, $inc: { version: 1 } },
    { returnDocument: 'after', runValidators: true, lean: true },
  );
  if (!saved) throw conflict(CHANGED, 'RAFFLE_CHANGED');
  return saved;
}

export async function listRaffles() {
  const date = await today();
  const raffles = await Raffle.find().sort({ createdAt: -1, _id: -1 }).limit(LIST_LIMIT).lean();
  return { items: await Promise.all(raffles.map(async (r) => serialize(r, await entriesOf(r, date), date))), today: date };
}

export async function getRaffle(id) {
  return detail(await load(id), await today());
}

export async function createRaffle(data) {
  const created = await Raffle.create(data);
  return detail(created.toObject(), await today());
}

export async function updateRaffle(id, data) {
  return detail(await save(await loadOpen(id), { $set: data }), await today());
}

export async function cancelRaffle(id) {
  return detail(await save(await loadOpen(id), { $set: { status: 'cancelled' } }), await today());
}

/** Adds a client by hand (or brings back one that was taken out). */
export async function addEntry(id, clientId) {
  const raffle = await loadOpen(id);
  if (!(await Client.exists({ _id: clientId }))) throw notFound('Esa clienta ya no existe.', 'CLIENT_NOT_FOUND');
  if (raffle.added.length >= RAFFLE_LIMITS.addedMax) throw unprocessable('Ya agregaste demasiadas clientas a mano.', 'TOO_MANY');
  // One who already takes part by her visits only has to stop being excluded.
  const present = (await liveEntries({ ...raffle, excluded: [] }, await today())).some((e) => String(e.clientId) === clientId);
  const update = { $pull: { excluded: clientId } };
  if (!present) update.$addToSet = { added: clientId };
  return detail(await save(raffle, update), await today());
}

export async function removeEntry(id, clientId) {
  return detail(await save(await loadOpen(id), { $pull: { added: clientId }, $addToSet: { excluded: clientId } }), await today());
}

/** Draws the winners once and freezes the list. Before the last day it asks for `early`. */
export async function drawRaffle(id, { early }, admin) {
  const raffle = await loadOpen(id);
  const date = await today();
  const phase = rafflePhase(raffle, date);
  if (phase === 'scheduled') throw unprocessable('Este sorteo todavía no empieza.', 'NOT_STARTED');
  if (phase === 'open' && !early) throw unprocessable('El sorteo aún no termina: todavía pueden sumarse visitas.', 'STILL_RUNNING');
  const entries = await liveEntries(raffle, date);
  if (entries.length < raffle.winnersCount) {
    throw unprocessable(entries.length ? 'Hay menos participantes que ganadoras.' : 'Todavía no hay participantes.', 'NOT_ENOUGH_PARTICIPANTS');
  }
  const drawnAt = currentInstant();
  const winners = pickWinners(entries, raffle.winnersCount, randomInt).map((e, i) => ({ clientId: e.clientId, name: e.name, phone: e.phone, position: i + 1, drawnAt }));
  return detail(await save(raffle, { $set: { status: 'drawn', entries, winners, drawnAt, drawnBy: admin.username } }), date);
}

async function loadWinner(id, clientId) {
  const raffle = await load(id);
  const index = raffle.winners.findIndex((w) => String(w.clientId) === clientId && !w.replacedAt);
  if (raffle.status !== 'drawn' || index < 0) throw notFound('Esa ganadora ya no está en el sorteo.', 'WINNER_NOT_FOUND');
  return { raffle, index, winner: raffle.winners[index] };
}

/** She did not answer or cannot claim it: another one is drawn from the same frozen list. */
export async function replaceWinner(id, clientId, { reason }) {
  const { raffle, index, winner } = await loadWinner(id, clientId);
  if (winner.deliveredAt) throw conflict('Ya recibió el premio.', 'ALREADY_DELIVERED');
  const drawn = ids(raffle.winners.map((w) => w.clientId));
  const [next] = pickWinners(raffle.entries.filter((e) => !drawn.has(String(e.clientId))), 1, randomInt);
  if (!next) throw unprocessable('No quedan más participantes para elegir.', 'NO_MORE_PARTICIPANTS');
  const at = currentInstant();
  const winners = raffle.winners.map((w, i) => (i === index ? { ...w, replacedAt: at, replacedReason: reason } : w));
  winners.push({ clientId: next.clientId, name: next.name, phone: next.phone, position: winner.position, drawnAt: at });
  return detail(await save(raffle, { $set: { winners } }), await today());
}

export async function setDelivered(id, clientId, { delivered }) {
  const { raffle, index } = await loadWinner(id, clientId);
  return detail(await save(raffle, { $set: { [`winners.${index}.deliveredAt`]: delivered ? currentInstant() : null } }), await today());
}
