import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, TODAY, resetData, startTestApp, stopTestApp } from './helpers.js';

let app;
let agent;
let models;

before(async () => {
  app = await startTestApp();
  models = await import('../models/index.js');
  const { hashPassword } = await import('../lib/password.js');
  await models.AdminUser.create({ username: 'tiago', passwordHash: await hashPassword('una-clave-muy-larga'), role: 'superadmin' });
  agent = request.agent(app);
  const res = await agent.post('/api/auth/login').set(CSRF).send({ username: 'tiago', password: 'una-clave-muy-larga' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

after(stopTestApp);

let counter = 0;
const code = () => {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let n = (counter += 1);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out = alphabet[n % alphabet.length] + out;
    n = Math.floor(n / alphabet.length);
  }
  return out;
};

/** A client with one attended visit on each of `dates`. */
async function clientWith(name, phone, dates) {
  const client = await models.Client.create({ name, phone, totalAppointments: dates.length, completedAppointments: dates.length });
  for (const date of dates) await visit(phone, date, { clientName: name });
  return String(client._id);
}

function visit(phone, date, extra = {}) {
  counter += 1;
  const minutes = (counter % 90) * 15;
  const timeSlot = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return models.Appointment.create({
    clientName: 'Ana',
    clientPhone: phone,
    serviceKey: 'manicura',
    serviceName: 'Manicura',
    durationMinutes: 15,
    date,
    timeSlot,
    endTime: timeSlot,
    occupiedTicks: [`${date}-${counter}`],
    bookingCode: code(),
    qrDataUrl: 'data:',
    status: 'completed',
    ...extra,
  });
}

const days = (n, month = '10') => Array.from({ length: n }, (_, i) => `2026-${month}-${String(i + 1).padStart(2, '0')}`);
const post = (url, body = {}) => agent.post(`/api/admin${url}`).set(CSRF).send(body);
const put = (url, body = {}) => agent.put(`/api/admin${url}`).set(CSRF).send(body);
const patch = (url, body = {}) => agent.patch(`/api/admin${url}`).set(CSRF).send(body);
const del = (url) => agent.delete(`/api/admin${url}`).set(CSRF);
const get = (url) => agent.get(`/api/admin${url}`);

async function at(iso, fn) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
  try {
    return await fn();
  } finally {
    setFixedInstant(NOW_ISO);
  }
}

describe('loyalty card', () => {
  beforeEach(resetData);

  it('is for the panel only', async () => {
    for (const url of ['/api/admin/loyalty', '/api/admin/raffles']) assert.equal((await request(app).get(url)).status, 401);
    const settings = (await request(app).get('/api/settings')).body.settings;
    assert.equal(settings.loyalty, undefined, 'the beta never shows on the portal');
  });

  it('fills one bottle per attended visit and nothing else', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(4));
    await visit('584141234567', '2026-10-20', { status: 'confirmed' });
    await visit('584141234567', '2026-10-21', { status: 'cancelled', holdsSlot: false });
    await visit('584141234567', '2026-12-20'); // attended on a future day: a mistake
    const { card, moves } = (await get(`/loyalty/${id}`)).body;
    assert.deepEqual([card.filled, card.required, card.missing, card.canRedeem], [4, 10, 6, false]);
    assert.equal(moves.length, 0);
  });

  it('follows «Asistió» and «Quitar asistencia» by itself', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(2));
    const pending = await visit('584141234567', TODAY, { status: 'confirmed' });
    await patch(`/appointments/${pending._id}/complete`).expect(200);
    assert.equal((await get(`/loyalty/${id}`)).body.card.filled, 3);
    await patch(`/appointments/${pending._id}/reopen`).expect(200);
    assert.equal((await get(`/loyalty/${id}`)).body.card.filled, 2);
  });

  it('claims the gift once the card is full, keeps the extra bottles and can be undone once', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(12));
    await put('/loyalty/rules', { visitsRequired: 10, reward: 'Manicura gratis', since: '' }).expect(200);
    const claimed = await post(`/loyalty/${id}/redeem`).expect(201);
    assert.equal(claimed.body.card.filled, 2);
    assert.deepEqual([claimed.body.moves[0].kind, claimed.body.moves[0].delta, claimed.body.moves[0].reason, claimed.body.moves[0].by], ['redeem', -10, 'Manicura gratis', 'tiago']);
    const again = await post(`/loyalty/${id}/redeem`);
    assert.deepEqual([again.status, again.body.code], [422, 'CARD_NOT_FULL']);

    const moveId = claimed.body.moves[0].id;
    // The price of a claim is what it took then, whatever the rules say now.
    await put('/loyalty/rules', { visitsRequired: 5, reward: '', since: '' }).expect(200);
    const undone = await post(`/loyalty/${id}/moves/${moveId}/undo`).expect(201);
    assert.equal(undone.body.card.balance, 12);
    assert.equal(undone.body.moves.find((m) => m.id === moveId).undone, true);
    assert.equal((await post(`/loyalty/${id}/moves/${moveId}/undo`)).status, 409);
  });

  it('two claims at once give one gift', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(10));
    const results = await Promise.all(Array.from({ length: 6 }, () => post(`/loyalty/${id}/redeem`)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.every((r) => [201, 409, 422].includes(r.status)), true);
    assert.equal((await get(`/loyalty/${id}`)).body.card.balance, 0);
  });

  it('adjusts by hand with a reason and never below zero', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(2));
    assert.equal((await post(`/loyalty/${id}/adjust`, { delta: 3, reason: 'Venía de antes' })).body.card.filled, 5);
    assert.equal((await post(`/loyalty/${id}/adjust`, { delta: 1, reason: ' ' })).status, 422);
    assert.equal((await post(`/loyalty/${id}/adjust`, { delta: 0, reason: 'Nada' })).status, 422);
    assert.equal((await post(`/loyalty/${id}/adjust`, { delta: -6, reason: 'De más' })).body.code, 'NOT_ENOUGH');
    assert.equal((await post(`/loyalty/${id}/adjust`, { delta: -5, reason: 'De más' })).body.card.filled, 0);
  });

  it('a visit undone after the claim leaves a debt, shown as an empty card', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(10));
    await post(`/loyalty/${id}/redeem`).expect(201);
    await models.Appointment.updateOne({ date: '2026-10-01' }, { $set: { status: 'confirmed' } });
    const { card } = (await get(`/loyalty/${id}`)).body;
    assert.deepEqual([card.balance, card.filled, card.missing], [-1, 0, 10]);
  });

  it('keeps her card when her phone changes, and the start day of the rules counts', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', [...days(3), '2026-11-02']);
    await patch(`/clients/${id}`, { name: 'Ana Ruiz', phone: '0414 765 4321' }).expect(200);
    assert.equal((await get(`/loyalty/${id}`)).body.card.filled, 4);
    await put('/loyalty/rules', { visitsRequired: 10, reward: '', since: '2026-11-01' }).expect(200);
    assert.equal((await get(`/loyalty/${id}`)).body.card.filled, 1);
    assert.equal((await put('/loyalty/rules', { visitsRequired: 2, reward: '', since: '' })).status, 422);
  });

  it('lists the fullest first, finds by name without accents and filters the ready ones', async () => {
    await clientWith('Beatriz Peña', '584141000001', days(3));
    await clientWith('Ana Ruiz', '584141000002', days(10));
    await clientWith('Carla Díaz', '584141000003', []);
    const all = (await get('/loyalty')).body;
    assert.deepEqual(all.items.map((c) => [c.name, c.filled]), [['Ana Ruiz', 10], ['Beatriz Peña', 3], ['Carla Díaz', 0]]);
    assert.deepEqual(all.summary, { clients: 3, active: 2, ready: 1 });
    assert.deepEqual((await get('/loyalty?q=pena')).body.items.map((c) => c.name), ['Beatriz Peña']);
    assert.deepEqual((await get('/loyalty?view=ready')).body.items.map((c) => c.name), ['Ana Ruiz']);
    const second = (await get('/loyalty?limit=2&page=2')).body;
    assert.deepEqual([second.items.length, second.pages, second.total], [1, 2, 3]);
  });

  it('deleting a client for good takes her card with her, audited', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(1));
    await post(`/loyalty/${id}/adjust`, { delta: 2, reason: 'Cortesía' }).expect(201);
    await post('/super/unlock', { key: '1111' }).expect(200);
    await del(`/super/clients/${id}`).expect(200);
    await post('/super/lock').expect(200);
    assert.equal(await models.LoyaltyMove.countDocuments(), 0);
    assert.equal((await models.PurgeLog.findOne().lean()).snapshot.loyaltyMoves.length, 1);
  });
});

describe('raffles', () => {
  beforeEach(resetData);

  const data = (over = {}) => ({ title: 'Sorteo de octubre', prize: 'Manicura gratis', startDate: '2026-10-01', endDate: '2026-10-31', entryMode: 'visits', winnersCount: 1, ...over });
  const create = async (over) => (await post('/raffles', data(over)).expect(201)).body.raffle;

  it('takes part whoever came in the period: a chance per visit, or one per client', async () => {
    await clientWith('Ana Ruiz', '584141000001', [...days(3), '2026-11-05']);
    await clientWith('Bea Peña', '584141000002', days(1));
    await clientWith('Carla Díaz', '584141000003', ['2026-09-30']);
    const raffle = await create();
    const { entries } = (await get(`/raffles/${raffle.id}`)).body;
    assert.deepEqual(entries.map((e) => [e.name, e.chances]), [['Ana Ruiz', 3], ['Bea Peña', 1]]);
    assert.equal(raffle.phase, 'ready');
    const one = (await put(`/raffles/${raffle.id}`, data({ entryMode: 'client' })).expect(200)).body;
    assert.deepEqual(one.entries.map((e) => e.chances), [1, 1]);
  });

  it('refuses bad data', async () => {
    assert.equal((await post('/raffles', data({ title: ' ' }))).status, 422);
    assert.equal((await post('/raffles', data({ endDate: '2026-09-01' }))).body.details[0].path, 'endDate');
    assert.equal((await post('/raffles', data({ winnersCount: 0 }))).status, 422);
    assert.equal((await post('/raffles', data({ status: 'drawn' }))).status, 422);
  });

  it('adds and takes out clients by hand', async () => {
    const ana = await clientWith('Ana Ruiz', '584141000001', days(2));
    const carla = await clientWith('Carla Díaz', '584141000003', []);
    const { id } = await create();
    const added = (await post(`/raffles/${id}/entries`, { clientId: carla }).expect(201)).body;
    assert.deepEqual(added.entries.map((e) => [e.name, e.chances, e.added]), [['Ana Ruiz', 2, false], ['Carla Díaz', 1, true]]);
    const out = (await del(`/raffles/${id}/entries/${ana}`).expect(200)).body;
    assert.deepEqual([out.entries.map((e) => e.name), out.excluded.map((e) => e.name)], [['Carla Díaz'], ['Ana Ruiz']]);
    const back = (await post(`/raffles/${id}/entries`, { clientId: ana }).expect(201)).body;
    assert.deepEqual(back.entries.map((e) => [e.name, e.added]), [['Ana Ruiz', false], ['Carla Díaz', false]].map(([n]) => [n, n === 'Carla Díaz']));
    assert.equal(back.excluded.length, 0);
  });

  it('draws once, freezes the list and never moves again', async () => {
    for (let i = 1; i <= 5; i += 1) await clientWith(`Clienta Número ${'ABCDE'[i - 1]}`, `58414100000${i}`, days(i));
    const { id } = await create({ winnersCount: 2 });
    const results = await Promise.all(Array.from({ length: 5 }, () => post(`/raffles/${id}/draw`)));
    assert.equal(results.filter((r) => r.status === 200).length, 1, 'only one draw counts');
    const drawn = (await get(`/raffles/${id}`)).body;
    assert.equal(drawn.raffle.status, 'drawn');
    assert.equal(new Set(drawn.raffle.winners.map((w) => w.clientId)).size, 2);
    assert.deepEqual([drawn.raffle.participants, drawn.raffle.chances, drawn.raffle.drawnBy], [5, 15, 'tiago']);

    await clientWith('Llegó Tarde', '584141000009', days(9));
    assert.equal((await get(`/raffles/${id}`)).body.entries.length, 5);
    assert.equal((await put(`/raffles/${id}`, data())).body.code, 'NOT_OPEN');
    assert.equal((await post(`/raffles/${id}/cancel`)).status, 409);
  });

  it('asks before drawing early and not at all before it starts', async () => {
    await clientWith('Ana Ruiz', '584141000001', ['2026-11-10']);
    const running = await create({ startDate: '2026-11-01', endDate: '2026-11-30' });
    assert.equal(running.phase, 'open');
    assert.equal((await post(`/raffles/${running.id}/draw`)).body.code, 'STILL_RUNNING');
    await post(`/raffles/${running.id}/draw`, { early: true }).expect(200);
    const later = await create({ startDate: '2026-12-01', endDate: '2026-12-24' });
    assert.equal((await post(`/raffles/${later.id}/draw`, { early: true })).body.code, 'NOT_STARTED');
    const { raffle } = await at('2026-12-25T14:00:00.000Z', async () => (await get(`/raffles/${later.id}`)).body);
    assert.equal(raffle.phase, 'ready');
  });

  it('needs enough participants', async () => {
    const { id } = await create();
    assert.equal((await post(`/raffles/${id}/draw`)).body.code, 'NOT_ENOUGH_PARTICIPANTS');
  });

  it('replaces a winner from the same list, and a delivered prize is final', async () => {
    await clientWith('Ana Ruiz', '584141000001', days(1));
    await clientWith('Bea Peña', '584141000002', days(1));
    const { id } = await create();
    const first = (await post(`/raffles/${id}/draw`).expect(200)).body.raffle.winners[0];
    const replaced = (await post(`/raffles/${id}/winners/${first.clientId}/replace`, { reason: 'No respondió' }).expect(200)).body.raffle.winners;
    assert.equal(replaced.length, 2);
    assert.equal(replaced[0].replacedReason, 'No respondió');
    assert.notEqual(replaced[1].clientId, first.clientId);
    assert.equal(replaced[1].position, 1);
    assert.equal((await post(`/raffles/${id}/winners/${first.clientId}/replace`, { reason: 'Otra vez' })).status, 404);
    assert.equal((await post(`/raffles/${id}/winners/${replaced[1].clientId}/replace`, { reason: 'Tampoco' })).body.code, 'NO_MORE_PARTICIPANTS');
    const delivered = await patch(`/raffles/${id}/winners/${replaced[1].clientId}`, { delivered: true }).expect(200);
    assert.ok(delivered.body.raffle.winners[1].deliveredAt);
    assert.equal((await post(`/raffles/${id}/winners/${replaced[1].clientId}/replace`, { reason: 'Ya no' })).body.code, 'ALREADY_DELIVERED');
  });

  it('is deleted only in superadmin mode, audited', async () => {
    const { id } = await create();
    assert.equal((await del(`/super/raffles/${id}`)).status, 403);
    await post('/super/unlock', { key: '1111' }).expect(200);
    await del(`/super/raffles/${id}`).expect(200);
    await post('/super/lock').expect(200);
    assert.equal((await get(`/raffles/${id}`)).status, 404);
    assert.equal((await models.PurgeLog.findOne().lean()).entity, 'raffle');
  });
});
