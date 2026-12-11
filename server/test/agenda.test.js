import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, booking, resetData, startTestApp, stopTestApp } from './helpers.js';

// Reconfirmation by WhatsApp and «Agenda de hoy» at 6:00 (agenda.service.js).
const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
const GEMINI = 'https://generativelanguage.googleapis.com/';
const TUESDAY = '2026-11-17';
// Tuesday 6:00 in Caracas (UTC-4).
const TUESDAY_6AM = '2026-11-17T10:00:00.000Z';
let app;

const state = { calls: [], gemini: [], geminiStatus: 200, answers: {} };
const realFetch = globalThis.fetch;

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeFetch(url, init = {}) {
  const u = String(url);
  if (u.startsWith(GEMINI)) {
    const body = JSON.parse(init.body);
    state.gemini.push(body);
    if (state.geminiStatus !== 200) return json(state.geminiStatus, { error: { message: 'boom' } });
    const items = JSON.parse(body.input.slice(body.input.indexOf('\n\n') + 2));
    const results = items.map((i) => ({ id: i.id, ...(state.answers[i.respuesta] || { intent: 'DUDA', confidence: 0.3 }) }));
    return json(200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ results }) }] }] });
  }
  if (!u.startsWith(EVO)) return realFetch(url, init);
  const path = u.slice(EVO.length);
  const body = init.body ? JSON.parse(init.body) : null;
  state.calls.push({ method: init.method, path, body });
  if (path.startsWith('/message/sendText/')) return json(201, { key: { id: `MSG${state.calls.length}` } });
  if (path.startsWith('/instance/connectionState/')) return json(200, { instance: { state: 'open' } });
  if (path.startsWith('/instance/fetchInstances')) return json(200, [{ name: 'nails-art', ownerJid: '584140000000@s.whatsapp.net' }]);
  if (path.startsWith('/webhook/set/')) return json(201, { webhook: body.webhook });
  return json(404, { response: { message: ['not found'] } });
}

const sends = () => state.calls.filter((c) => c.path.startsWith('/message/sendText/'));

async function at(iso) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
}

async function webhookUrlPath() {
  const { webhookToken } = await import('../services/agenda.service.js');
  return `/api/webhooks/whatsapp/${webhookToken()}`;
}

/** What Evolution posts for one incoming message. */
function incoming(phone, message, { id = `IN${Math.random()}`, fromMe = false, jid } = {}) {
  return {
    event: 'messages.upsert',
    instance: 'nails-art',
    data: {
      key: { remoteJid: jid || `${phone}@s.whatsapp.net`, fromMe, id },
      message,
      messageType: Object.keys(message)[0],
      messageTimestamp: Math.floor(new Date('2026-11-16T23:30:00Z').getTime() / 1000),
    },
  };
}

const agenda = () => request(app).get('/api/cron/agenda').set('Authorization', `Bearer ${SECRET}`);

async function loginAgent() {
  const agent = request.agent(app);
  const { AdminUser } = await import('../models/index.js');
  if (!(await AdminUser.exists({ username: 'tiago' }))) {
    const { hashPassword } = await import('../lib/password.js');
    await AdminUser.create({ username: 'tiago', passwordHash: await hashPassword('una-clave-muy-larga'), role: 'superadmin' });
  }
  const res = await agent.post('/api/auth/login').set(CSRF).send({ username: 'tiago', password: 'una-clave-muy-larga' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return agent;
}

/** Five appointments on Tuesday, booked Monday with WhatsApp off (no confirmations in the way). */
async function bookTuesday() {
  const { getSettingsDoc } = await import('../services/settings.service.js');
  const { Settings } = await import('../models/index.js');
  await getSettingsDoc();
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.whatsappEnabled': false } });
  const people = [
    ['09:00', 'Ana Ruiz', '04141111111'],
    ['10:00', 'Bea Gil', '04142222222'],
    ['11:00', 'Carla Paz', '04143333333'],
    ['14:00', 'Dani Sol', '04144444444'],
    ['16:00', 'Eva Luz', '04145555555'],
  ];
  const ids = {};
  for (const [timeSlot, clientName, clientPhone] of people) {
    const res = await request(app).post('/api/appointments').set(CSRF).send(booking({ date: TUESDAY, timeSlot, clientName, clientPhone }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    ids[clientName.split(' ')[0]] = res.body.appointment.id;
  }
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.whatsappEnabled': true } });
  return ids;
}

before(async () => {
  app = await startTestApp();
  globalThis.fetch = fakeFetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ['CRON_SECRET', 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];
  await stopTestApp();
});

beforeEach(async () => {
  await resetData();
  Object.assign(state, { calls: [], gemini: [], geminiStatus: 200, answers: {} });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = EVO;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  process.env.GEMINI_API_KEY = 'gemini-key';
  await at(NOW_ISO);
});

describe('reconfirmation replies (webhook)', () => {
  it('stores only client replies about an appointment of today or tomorrow', async () => {
    await bookTuesday();
    await at('2026-11-16T23:30:00.000Z');
    const url = await webhookUrlPath();
    const post = (body) => request(app).post(url).send(body);
    assert.equal((await post(incoming('584141111111', { conversation: 'Sí, ahí estaré 💅' }, { id: 'A1' }))).body.stored, 1);
    // The same message twice (Evolution retries) is stored once.
    assert.equal((await post(incoming('584141111111', { conversation: 'Sí, ahí estaré 💅' }, { id: 'A1' }))).body.stored, 0);
    // Our own messages, groups and numbers without an appointment are never stored.
    assert.equal((await post(incoming('584141111111', { conversation: 'Hola' }, { fromMe: true }))).body.stored, 0);
    assert.equal((await post(incoming('584141111111', { conversation: 'Hola' }, { jid: '120363@g.us' }))).body.stored, 0);
    assert.equal((await post(incoming('584149999999', { conversation: 'Hola' }))).body.stored, 0);
    // Other events are ignored.
    assert.equal((await post({ event: 'connection.update', data: {} })).body.stored, 0);

    const { InboundMessage } = await import('../models/index.js');
    assert.equal(await InboundMessage.countDocuments(), 1);
  });

  it('refuses a wrong token, and needs no CSRF header', async () => {
    const res = await request(app).post('/api/webhooks/whatsapp/token-falso').send(incoming('584141111111', { conversation: 'Sí' }));
    assert.equal(res.status, 404);
  });

  it('registers the webhook once when WhatsApp is linked', async () => {
    const cron = () => request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`);
    assert.equal((await cron()).body.webhook, 'registered');
    const set = state.calls.filter((c) => c.path.startsWith('/webhook/set/'));
    assert.equal(set.length, 1);
    assert.equal(set[0].body.webhook.url, `https://nails-art.test${await webhookUrlPath()}`);
    assert.deepEqual(set[0].body.webhook.events, ['MESSAGES_UPSERT']);
    assert.equal((await cron()).body.webhook, 'ok');
    assert.equal(state.calls.filter((c) => c.path.startsWith('/webhook/set/')).length, 1);
  });
});

describe('«Agenda de hoy» at 6:00', () => {
  it('reads every reply, confirms only the sure ones and sends the agenda to her own chat', async () => {
    const ids = await bookTuesday();
    await at('2026-11-16T23:30:00.000Z');
    const url = await webhookUrlPath();
    const post = (phone, message) => request(app).post(url).send(incoming(phone, message));
    await post('584141111111', { conversation: 'Sí, ahí estaré 💅' });
    await post('584142222222', { audioMessage: { seconds: 7 } });
    await post('584143333333', { extendedTextMessage: { text: '¿La puedo pasar para el jueves?' } });
    await post('584145555555', { conversation: 'ok' });
    state.answers = {
      'Sí, ahí estaré 💅': { intent: 'CONFIRMA', confidence: 0.95 },
      '¿La puedo pasar para el jueves?': { intent: 'QUIERE_REAGENDAR', confidence: 0.9 },
      ok: { intent: 'CONFIRMA', confidence: 0.55 },
    };

    await at(TUESDAY_6AM);
    const res = await agenda();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.appointments, 5);
    assert.equal(res.body.confirmed, 1);
    assert.equal(res.body.toCheck, 4);

    // One Gemini call, only for the text replies, with no name or phone in it.
    assert.equal(state.gemini.length, 1);
    const sentToAi = state.gemini[0].input;
    assert.match(sentToAi, /ahí estaré/);
    assert.doesNotMatch(sentToAi, /Ana|Bea|Carla|Dani|Eva|58414/);
    assert.equal(state.gemini[0].store, false);

    const { Appointment } = await import('../models/index.js');
    const byName = async (n) => (await Appointment.findById(ids[n]).lean()).reconfirmation;
    assert.equal((await byName('Ana')).status, 'confirmed');
    assert.equal((await byName('Ana')).by, 'ai');
    assert.equal((await byName('Bea')).status, 'review');
    assert.equal((await byName('Bea')).reason, 'mandó un audio');
    assert.equal((await byName('Carla')).status, 'reschedule');
    assert.equal((await byName('Dani')).status, 'no_reply');
    assert.equal((await byName('Eva')).status, 'review');
    assert.equal((await byName('Eva')).reason, 'respuesta dudosa');
    // Nothing is cancelled or moved by itself.
    assert.equal(await Appointment.countDocuments({ status: 'confirmed', date: TUESDAY }), 5);

    const [sent] = sends();
    assert.equal(sends().length, 1);
    assert.equal(sent.body.number, '584140000000');
    const text = sent.body.text;
    assert.match(text, /Agenda de hoy · martes, 17 de noviembre/);
    assert.match(text, /5 citas: 1 confirmada, 4 por revisar/);
    assert.ok(text.indexOf('POR REVISAR') < text.indexOf('CONFIRMADAS'));
    assert.match(text, /10:00 a\. m\. · Bea Gil · \+58 414-222-2222 _\(mandó un audio\)_/);
    assert.match(text, /no respondió/);
    assert.match(text, /quiere reagendar/);
    assert.match(text.slice(text.indexOf('CONFIRMADAS')), /Ana Ruiz/);

    // Called again (the scheduler retries): nothing new goes out and Gemini is not asked again.
    const again = await agenda();
    assert.equal(again.body.skipped, 'already_sent');
    assert.equal(sends().length, 1);
    assert.equal(state.gemini.length, 1);
  });

  it('with Gemini down nothing is confirmed by itself, and the agenda still goes out', async () => {
    await bookTuesday();
    await at('2026-11-16T23:30:00.000Z');
    await request(app).post(await webhookUrlPath()).send(incoming('584141111111', { conversation: 'Sí voy' }));
    state.geminiStatus = 500;
    await at(TUESDAY_6AM);
    const res = await agenda();
    assert.equal(res.body.confirmed, 0);
    assert.match(sends()[0].body.text, /no se pudo leer su respuesta/);
  });

  it('keeps what the salon marked, and says so on a day without appointments', async () => {
    const ids = await bookTuesday();
    const agent = await loginAgent();
    const marked = await agent.patch(`/api/admin/appointments/${ids.Dani}/reconfirmation`).set(CSRF).send({ status: 'confirmed' });
    assert.equal(marked.status, 200, JSON.stringify(marked.body));
    await at(TUESDAY_6AM);
    await agenda();
    const { Appointment } = await import('../models/index.js');
    const dani = (await Appointment.findById(ids.Dani).lean()).reconfirmation;
    assert.equal(dani.status, 'confirmed');
    assert.equal(dani.by, 'salon');

    // Wednesday: no appointments.
    await at('2026-11-18T10:00:00.000Z');
    await agenda();
    assert.match(sends().at(-1).body.text, /Hoy no tienes citas/);
  });

  it('a moved appointment needs a new reconfirmation; the switch turns the agenda off', async () => {
    const ids = await bookTuesday();
    const agent = await loginAgent();
    await agent.patch(`/api/admin/appointments/${ids.Ana}/reconfirmation`).set(CSRF).send({ status: 'confirmed' });
    const moved = await agent.patch(`/api/admin/appointments/${ids.Ana}/reschedule`).set(CSRF).send({ date: TUESDAY, timeSlot: '17:30' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.appointment.reconfirmation, null);

    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.dailyAgenda': false } });
    await at(TUESDAY_6AM);
    assert.equal((await agenda()).body.skipped, 'disabled');
    assert.equal(sends().length, 0);
  });

  it('refuses calls without the secret', async () => {
    assert.equal((await request(app).get('/api/cron/agenda')).status, 401);
  });
});
