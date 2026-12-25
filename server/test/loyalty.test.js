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

// Visits here fall on consecutive days: the extra for a quick return is off except in its own test.
const RULES = {
  prizes: [{ at: 5, reward: '50% de descuento' }, { at: 10, reward: 'Manicura o pedicura gratis' }],
  returnBottles: 0,
  returnDays: 30,
  referralBottles: 1,
  referralEvery: 4,
  referralReward: 'Manicura gratis',
  ticketMonths: 1,
};
const rulesWith = (over) => put('/loyalty/rules', { ...RULES, ...over });
/** The program is a demo until this day; without a day, a demo. */
const startOn = async (date) => {
  await get('/settings');
  await models.Settings.updateOne({ key: 'main' }, { $set: { loyaltyStartsOn: date } });
};
const startedLongAgo = async () => {
  await resetData();
  await startOn('2026-01-01');
  await rulesWith({}).expect(200);
};
const card = async (id) => (await get(`/loyalty/${id}`)).body.card;
const claim = (id, body = { source: 'card', at: 10 }) => post(`/loyalty/${id}/tickets`, body);
const codes = (res) => [res.status, res.body.code];

describe('loyalty card', () => {
  beforeEach(startedLongAgo);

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
    assert.deepEqual([card.filled, card.required, card.missing, card.hasPrize], [4, 10, 6, false]);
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

  it('starts with the prizes Tiago asked for', async () => {
    await resetData();
    const { rules } = (await get('/loyalty')).body;
    assert.deepEqual(rules.prizes.map((p) => p.at), [5, 10]);
    assert.deepEqual([rules.referralEvery, rules.returnDays, rules.ticketMonths], [4, 30, 1]);
  });

  it('claims half a card or a full one, keeps the extra bottles and freezes what the ticket says', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(12));
    assert.deepEqual((await card(id)).options.map((o) => o.at), [5, 10]);
    const { body } = await claim(id).expect(201);
    assert.equal(body.card.filled, 2);
    const { ticket } = body;
    assert.match(ticket.code, /^[A-Z2-9]{8}$/);
    assert.deepEqual([ticket.reward, ticket.bottles, ticket.startsOn, ticket.expiresOn, ticket.phase, ticket.by], ['Manicura o pedicura gratis', 10, TODAY, '2026-12-16', 'active', 'tiago']);
    assert.deepEqual(codes(await claim(id, { source: 'card', at: 5 })), [422, 'NOT_ENOUGH']);
    assert.deepEqual(codes(await claim(id, { source: 'card', at: 7 })), [409, 'PRIZE_CHANGED']);

    await rulesWith({ prizes: [{ at: 3, reward: 'Otra cosa' }], ticketMonths: 6 }).expect(200);
    const same = (await get(`/loyalty/tickets/${ticket.code}`)).body.ticket;
    assert.deepEqual([same.reward, same.bottles, same.expiresOn], ['Manicura o pedicura gratis', 10, '2026-12-16']);
    // Cancelling gives back what it cost then, whatever the rules say now, and only once.
    await post(`/loyalty/tickets/${ticket.code}/cancel`).expect(200);
    assert.equal((await card(id)).balance, 12);
    assert.deepEqual(codes(await post(`/loyalty/tickets/${ticket.code}/cancel`)), [409, 'TICKET_CLOSED']);
    assert.equal((await card(id)).balance, 12);
  });

  it('two claims at once give one ticket', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(10));
    const results = await Promise.all(Array.from({ length: 6 }, () => claim(id)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.every((r) => [201, 409, 422].includes(r.status)), true);
    assert.equal((await card(id)).balance, 0);
    assert.equal(await models.LoyaltyMove.countDocuments(), 1);
  });

  it('a visit within the month fills an extra bottle', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', ['2026-08-01', '2026-10-20', TODAY]);
    await rulesWith({ returnBottles: 1 }).expect(200);
    assert.deepEqual((await card(id)).earned, { visits: 3, returns: 1, referrals: 0 });
    assert.equal((await card(id)).filled, 4);
    // A second service on the same day is one more bottle, not a return.
    await visit('584141234567', TODAY);
    assert.deepEqual([(await card(id)).earned.returns, (await card(id)).filled], [1, 5]);
    await rulesWith({ returnBottles: 0 }).expect(200);
    assert.equal((await card(id)).filled, 4);
  });

  it('a recommended client fills a bottle once she comes, and only for one friend', async () => {
    const ana = await clientWith('Ana Ruiz', '584141000001', []);
    const bea = await clientWith('Bea Peña', '584141000002', days(1));
    const carla = await clientWith('Carla Díaz', '584141000003', []);
    const add = (id, clientId) => post(`/loyalty/${id}/referrals`, { clientId });
    assert.equal((await add(ana, bea).expect(201)).body.card.filled, 1);
    const pending = (await add(ana, carla).expect(201)).body;
    assert.deepEqual([pending.card.filled, pending.referrals.map((r) => [r.name, r.status])], [1, [['Bea Peña', 'came'], ['Carla Díaz', 'pending']]]);
    await visit('584141000003', TODAY);
    assert.equal((await card(ana)).filled, 2);
    assert.equal((await get('/loyalty')).body.items.find((c) => c.id === ana).filled, 2, 'the board counts the same');

    assert.equal((await add(ana, bea).expect(201)).body.card.filled, 2, 'adding her again changes nothing');
    assert.deepEqual(codes(await add(carla, bea)), [409, 'ALREADY_REFERRED']);
    assert.deepEqual(codes(await add(ana, ana)), [422, 'SELF_REFERRAL']);
    assert.deepEqual(codes(await add(bea, ana)), [409, 'REFERRAL_LOOP']);
    assert.equal((await del(`/loyalty/${ana}/referrals/${bea}`).expect(200)).body.card.filled, 1);
  });

  it('two friends claiming the same client at once: only one gets her', async () => {
    const ids = await Promise.all(['Ana Ruiz', 'Bea Peña'].map((n, i) => clientWith(n, `58414100000${i}`, [])));
    const carla = await clientWith('Carla Díaz', '584141000003', days(1));
    const results = await Promise.all(ids.map((id) => post(`/loyalty/${id}/referrals`, { clientId: carla })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  });

  it('every 4 recommended clients give one gift that costs no bottles', async () => {
    const ana = await clientWith('Ana Ruiz', '584141000000', []);
    for (let i = 1; i <= 5; i += 1) {
      const id = await clientWith(`Amiga ${'ABCDE'[i - 1]}`, `58414100000${i}`, days(1));
      if (i === 4) assert.deepEqual(codes(await claim(ana, { source: 'referrals' })), [422, 'NOT_ENOUGH']);
      await post(`/loyalty/${ana}/referrals`, { clientId: id }).expect(201);
    }
    assert.deepEqual([(await card(ana)).referralGifts, (await card(ana)).referralToward], [1, 1]);
    const results = await Promise.all(Array.from({ length: 4 }, () => claim(ana, { source: 'referrals' })));
    const given = results.filter((r) => r.status === 201);
    assert.equal(given.length, 1);
    assert.deepEqual([given[0].body.ticket.reward, given[0].body.ticket.bottles, given[0].body.card.filled], ['Manicura gratis', 0, 5]);
    assert.deepEqual([(await card(ana)).referralGifts, (await card(ana)).referralToward], [0, 1]);
    await post(`/loyalty/tickets/${given[0].body.ticket.code}/cancel`).expect(200);
    assert.equal((await card(ana)).referralGifts, 1);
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
    await claim(id).expect(201);
    await models.Appointment.updateOne({ date: '2026-10-01' }, { $set: { status: 'confirmed' } });
    const c = await card(id);
    assert.deepEqual([c.balance, c.filled, c.missing, c.hasPrize], [-1, 0, 10, false]);
  });

  it('keeps her card when her phone changes', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(4));
    await patch(`/clients/${id}`, { name: 'Ana Ruiz', phone: '0414 765 4321' }).expect(200);
    assert.equal((await get(`/loyalty/${id}`)).body.card.filled, 4);
  });

  it('refuses rules that make no sense', async () => {
    const refused = async (over, path) => {
      const res = await rulesWith(over);
      assert.deepEqual([res.status, res.body.details?.[0].path], [422, path], JSON.stringify(over));
    };
    await refused({ prizes: [] }, 'prizes');
    await refused({ prizes: [{ at: 5, reward: 'Una' }, { at: 5, reward: 'Otra' }] }, 'prizes');
    await refused({ prizes: [{ at: 2, reward: 'Muy fácil' }] }, 'prizes');
    await refused({ prizes: [{ at: 10, reward: 'Gratis' }, { at: 5, reward: ' ' }] }, 'prizes.1.reward');
    await refused({ ticketMonths: 0 }, 'ticketMonths');
    await refused({ returnDays: 1 }, 'returnDays');
    const saved = (await rulesWith({ prizes: [...RULES.prizes].reverse() }).expect(200)).body.rules;
    assert.deepEqual(saved.prizes, RULES.prizes, 'kept in order');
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
    const friend = await clientWith('Bea Peña', '584141000002', []);
    await post(`/loyalty/${id}/adjust`, { delta: 2, reason: 'Cortesía' }).expect(201);
    await post(`/loyalty/${id}/referrals`, { clientId: friend }).expect(201);
    await post('/super/unlock', { key: '1111' }).expect(200);
    await del(`/super/clients/${id}`).expect(200);
    await post('/super/lock').expect(200);
    assert.equal(await models.LoyaltyMove.countDocuments(), 0);
    assert.equal((await models.PurgeLog.findOne().lean()).snapshot.loyaltyMoves.length, 1);
    // Whoever she recommended is free to belong to another friend.
    assert.equal((await models.Client.findById(friend).lean()).referredBy, undefined);
  });
});

describe('golden tickets', () => {
  beforeEach(startedLongAgo);
  const use = (code, used = true) => patch(`/loyalty/tickets/${code}`, { used });
  const ticketFor = async (body, name = 'Ana Ruiz', phone = '584141234567') => {
    const id = await clientWith(name, phone, days(10));
    return (await claim(id, { source: 'card', at: 10, ...body }).expect(201)).body.ticket;
  };

  it('is used once, inside its dates, and a mistake can be undone', async () => {
    const { code } = await ticketFor({ startsOn: '2026-11-20' });
    assert.deepEqual(codes(await use(code)), [422, 'TICKET_NOT_STARTED']);
    await at('2026-12-20T14:00:00.000Z', async () => {
      const results = await Promise.all(Array.from({ length: 4 }, () => use(code)));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409], 'the last day still counts, and only once');
      assert.deepEqual(codes(await post(`/loyalty/tickets/${code}/cancel`)), [409, 'TICKET_CLOSED']);
      await use(code, false).expect(200);
      assert.deepEqual(codes(await use(code, false)), [409, 'TICKET_NOT_USED']);
    });
    await at('2026-12-21T14:00:00.000Z', async () => assert.deepEqual(codes(await use(code)), [422, 'TICKET_EXPIRED']));
  });

  it('refuses a start in the past or too far away', async () => {
    const id = await clientWith('Ana Ruiz', '584141234567', days(10));
    for (const startsOn of ['2026-11-15', '2027-06-01']) {
      assert.deepEqual(codes(await claim(id, { source: 'card', at: 10, startsOn })), [422, 'BAD_START']);
    }
    assert.equal((await card(id)).balance, 10);
  });

  it('lists by state and finds by name or by code, however it is typed', async () => {
    const ana = await ticketFor({});
    const bea = await ticketFor({}, 'Beatriz Peña', '584141000002');
    await use(bea.code).expect(200);
    const list = async (query) => (await get(`/loyalty/tickets?${query}`)).body;
    assert.deepEqual((await list('view=active')).items.map((t) => t.name), ['Ana Ruiz']);
    assert.deepEqual((await list('view=used')).items.map((t) => t.name), ['Beatriz Peña']);
    assert.deepEqual((await list('view=all&q=pena')).items.map((t) => t.code), [bea.code]);
    assert.deepEqual((await list(`view=all&q=${ana.code.slice(0, 4).toLowerCase()}-${ana.code.slice(4)}`)).items.map((t) => t.code), [ana.code]);
    assert.deepEqual((await list('')).summary, { active: 1, used: 1, expired: 0 });
    await at('2027-01-05T14:00:00.000Z', async () => assert.deepEqual((await list('view=expired')).items.map((t) => t.code), [ana.code]));
    assert.deepEqual(codes(await get('/loyalty/tickets/ZZZZZZZZ')), [404, 'TICKET_NOT_FOUND']);
    assert.equal((await request(app).get(`/api/admin/loyalty/tickets/${ana.code}`)).status, 401);
  });
});

describe('demo until the program starts', () => {
  beforeEach(resetData);

  it('is a demo by default, and no screen can start it', async () => {
    assert.equal((await get('/loyalty')).body.demo, true);
    assert.equal((await put('/loyalty/rules', { ...RULES, startsOn: TODAY })).status, 422);
    assert.equal((await patch('/settings', { loyaltyStartsOn: TODAY })).status >= 400, true);
    await rulesWith({}).expect(200);
    assert.equal((await get('/settings')).body.settings.loyaltyStartsOn, '');
    assert.equal((await get('/loyalty')).body.demo, true);
  });

  it('nothing done in the demo counts once it starts: everyone begins at zero', async () => {
    const ana = await clientWith('Ana Ruiz', '584141000001', days(12));
    const bea = await clientWith('Bea Peña', '584141000002', days(1));
    const carla = await clientWith('Carla Díaz', '584141000003', []);
    await post(`/loyalty/${ana}/adjust`, { delta: 2, reason: 'Probando' }).expect(201);
    await post(`/loyalty/${ana}/referrals`, { clientId: bea }).expect(201);
    await post(`/loyalty/${ana}/referrals`, { clientId: carla }).expect(201);
    const { ticket } = (await claim(ana).expect(201)).body;
    assert.equal(ticket.demo, true);
    assert.equal((await get('/loyalty/tickets')).body.total, 1);

    // The day before it is still a demo; on the day it is not.
    await startOn('2026-11-17');
    assert.equal((await get('/loyalty')).body.demo, true);
    await at('2026-11-17T14:00:00.000Z', async () => {
      const board = (await get('/loyalty')).body;
      assert.deepEqual([board.demo, board.summary.active, board.summary.ready], [false, 0, 0]);
      const fresh = (await get(`/loyalty/${ana}`)).body;
      assert.deepEqual([fresh.card.balance, fresh.moves.length, fresh.referrals.length], [0, 0, 0]);
      assert.equal((await get('/loyalty/tickets?view=all')).body.total, 0);
      assert.deepEqual(codes(await get(`/loyalty/tickets/${ticket.code}`)), [404, 'TICKET_NOT_FOUND']);
      assert.deepEqual(codes(await patch(`/loyalty/tickets/${ticket.code}`, { used: true })), [404, 'TICKET_NOT_FOUND']);

      // Her first visit after the start fills one bottle, even if she came the week before.
      await visit('584141000001', '2026-11-17');
      assert.deepEqual((await card(ana)).earned, { visits: 1, returns: 0, referrals: 0 });
      // The real card takes moves although the demo left some, and Carla is free to be recommended for real.
      const real = (await post(`/loyalty/${ana}/adjust`, { delta: 4, reason: 'Cortesía' }).expect(201)).body;
      assert.equal(real.card.balance, 5);
      await post(`/loyalty/${bea}/referrals`, { clientId: carla }).expect(201);
      await visit('584141000003', '2026-11-17');
      assert.equal((await card(bea)).filled, 1);
      const issued = (await claim(ana, { source: 'card', at: 5 }).expect(201)).body.ticket;
      assert.equal(issued.demo, false);
    });
  });

  it('one who was already a client before the start does not count as recommended', async () => {
    const ana = await clientWith('Ana Ruiz', '584141000001', []);
    const bea = await clientWith('Bea Peña', '584141000002', days(1));
    await startOn('2026-11-01');
    await post(`/loyalty/${ana}/referrals`, { clientId: bea }).expect(201);
    await visit('584141000002', TODAY);
    const { card: anas, referrals } = (await get(`/loyalty/${ana}`)).body;
    assert.deepEqual([anas.balance, referrals[0].status], [0, 'before']);
    assert.equal((await get('/loyalty')).body.items.find((c) => c.id === ana).balance, 0, 'the board counts the same');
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
