import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';

import { CSRF, NOW_ISO, booking, resetData, startTestApp, stopTestApp } from './helpers.js';

// Reconfirmation by WhatsApp and «Agenda de hoy» at 6:00 (agenda.service.js).
const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
const GEMINI = 'https://generativelanguage.googleapis.com/';
const TUESDAY = '2026-11-17';
// Tuesday 6:00 in Caracas (UTC-4).
const TUESDAY_6AM = '2026-11-17T10:00:00.000Z';
// Monday 19:00 in Caracas: when the reminders for Tuesday go out.
const MONDAY_7PM = '2026-11-16T23:00:00.000Z';
let app;

// connection: what Evolution reports ('down' = it does not answer, like Render waking up).
// reconnectsTo: what /instance/connect brings back for a dropped session.
const FRESH = () => ({ calls: [], gemini: [], geminiStatus: 200, answers: {}, connection: 'open', reconnectsTo: 'open' });
const state = FRESH();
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
  if (state.connection === 'down') throw new TypeError('fetch failed');
  if (path.startsWith('/message/sendText/') || path.startsWith('/message/sendMedia/')) return json(201, { key: { id: `MSG${state.calls.length}` } });
  if (path.startsWith('/instance/connectionState/')) return json(200, { instance: { state: state.connection } });
  if (path.startsWith('/instance/connect/')) {
    // Evolution v2 answers a 'close' instance with its QR fields, whether the session came back or not.
    if (state.reconnectsTo === 'open') state.connection = 'open';
    return json(200, { pairingCode: null, code: null, base64: null, count: 0 });
  }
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

/**
 * Five appointments on Tuesday, booked Monday morning with WhatsApp off (no confirmations in the
 * way). With `reminded`, each got its reminder Monday at 7 p.m., as the 10-minute job does.
 */
async function bookTuesday({ reminded = true } = {}) {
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
  const { Appointment, Notification } = await import('../models/index.js');
  // The test clock does not reach Mongoose timestamps: booked Monday 10:00 Caracas.
  await Appointment.collection.updateMany({}, { $set: { createdAt: new Date(NOW_ISO) } });
  if (reminded) {
    const sentAt = new Date(MONDAY_7PM);
    await Notification.insertMany(
      people.map(([timeSlot, clientName, clientPhone]) => ({
        key: `reminder:${ids[clientName.split(' ')[0]]}`,
        kind: 'reminder',
        appointmentId: ids[clientName.split(' ')[0]],
        appointmentDate: TUESDAY,
        appointmentTime: timeSlot,
        clientName,
        phone: `58${clientPhone.slice(1)}`,
        text: 'Te recordamos tu cita de mañana. ¿Me confirmas si vienes?',
        status: 'sent',
        sentAt,
        expiresAt: new Date('2026-11-18T00:00:00.000Z'),
      })),
    );
  }
  return ids;
}

/** Books one more Tuesday appointment as if it were made at `iso` (Caracas wall time in the comment). */
async function bookAt(iso, { timeSlot, clientName, clientPhone }) {
  const { Settings, Appointment } = await import('../models/index.js');
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.whatsappEnabled': false } });
  const res = await request(app).post('/api/appointments').set(CSRF).send(booking({ date: TUESDAY, timeSlot, clientName, clientPhone }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.whatsappEnabled': true } });
  await Appointment.collection.updateOne({ _id: new mongoose.Types.ObjectId(res.body.appointment.id) }, { $set: { createdAt: new Date(iso) } });
  return res.body.appointment.id;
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
  Object.assign(state, FRESH());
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

  it('«no respondió» only when she was asked: a booking from last night counts as confirmed', async () => {
    // Booked Monday morning, but WhatsApp was down at 7 p.m.: their reminders never went out.
    await bookTuesday({ reminded: false });
    const fina = await bookAt('2026-11-17T01:30:00.000Z', { timeSlot: '15:00', clientName: 'Fina Mar', clientPhone: '04146666666' }); // Monday 21:30
    const gala = await bookAt('2026-11-17T09:30:00.000Z', { timeSlot: '17:30', clientName: 'Gala Rey', clientPhone: '04147777777' }); // Tuesday 5:30
    await at(TUESDAY_6AM);
    const res = await agenda();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.appointments, 7);
    assert.equal(res.body.confirmed, 2);
    assert.equal(res.body.toCheck, 5);
    assert.equal(state.gemini.length, 0, 'no replies, nothing for the AI');

    const { Appointment } = await import('../models/index.js');
    const of = async (id) => (await Appointment.findById(id).lean()).reconfirmation;
    assert.deepEqual([(await of(fina)).status, (await of(fina)).reason], ['confirmed', 'reservó anoche']);
    assert.deepEqual([(await of(gala)).status, (await of(gala)).reason], ['confirmed', 'reservó hoy']);
    const text = sends()[0].body.text;
    assert.doesNotMatch(text, /no respondió/);
    assert.match(text.slice(0, text.indexOf('CONFIRMADAS')), /9:00 a\. m\. · Ana Ruiz · \+58 414-111-1111 _\(el recordatorio no salió\)_/);
    assert.match(text.slice(text.indexOf('CONFIRMADAS')), /3:00 p\. m\. · Fina Mar · \+58 414-666-6666 _\(reservó anoche\)_/);
  });

  it('waits for WhatsApp: no send while Evolution wakes up, and a later run sends it', async () => {
    const ids = await bookTuesday();
    await at(TUESDAY_6AM);
    state.connection = 'down';
    const first = await agenda();
    assert.equal(first.status, 503);
    assert.equal(first.body.connection, 'unreachable');
    assert.equal(sends().length, 0);
    // Nothing decided yet: replies held back by the same outage may still come in.
    const { Appointment, Notification } = await import('../models/index.js');
    assert.equal((await Appointment.findById(ids.Ana).lean()).reconfirmation, undefined);
    assert.equal(await Notification.countDocuments({ kind: 'agenda' }), 0, 'nothing half-sent to block the retry');
    assert.equal(state.gemini.length, 0);

    // Her reply arrives once WhatsApp is back, before the next run.
    await at('2026-11-17T10:05:00.000Z');
    state.connection = 'open';
    await request(app).post(await webhookUrlPath()).send(incoming('584141111111', { conversation: 'Sí voy' }));
    state.answers = { 'Sí voy': { intent: 'CONFIRMA', confidence: 0.9 } };

    await at('2026-11-17T10:10:00.000Z');
    state.connection = 'connecting';
    assert.equal((await agenda()).status, 503);
    assert.equal(sends().length, 0);

    await at('2026-11-17T10:20:00.000Z');
    state.connection = 'open';
    const third = await agenda();
    assert.equal(third.status, 200, JSON.stringify(third.body));
    assert.equal(third.body.outcome, 'sent');
    assert.equal(sends().length, 1);
    assert.equal((await Appointment.findById(ids.Ana).lean()).reconfirmation.status, 'confirmed', 'her late reply counts');
    assert.equal((await agenda()).body.skipped, 'already_sent');
  });

  it('«un rato antes» mode: a reminder still to come today is not a confirmation', async () => {
    await bookTuesday({ reminded: false });
    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.reminderMinutes': 60 } });
    await at(TUESDAY_6AM);
    const res = await agenda();
    assert.equal(res.body.confirmed, 0, JSON.stringify(res.body));
    assert.match(sends()[0].body.text, /Ana Ruiz · \+58 414-111-1111 _\(su recordatorio sale más tarde\)_/);
  });

  it('a reminder that may not have arrived, a move by the salon last night, and reminders off', async () => {
    const ids = await bookTuesday();
    const { Appointment, Notification, Settings } = await import('../models/index.js');
    // Ana's reminder timed out: it may or may not have reached her.
    await Notification.updateOne({ appointmentId: ids.Ana }, { $set: { status: 'failed', uncertain: true }, $unset: { sentAt: 1 } });
    // Karen moved Bea to 15:00 at 21:30 last night, and Bea got the change notice.
    const agent = await loginAgent();
    await at('2026-11-17T01:30:00.000Z');
    const moved = await agent.patch(`/api/admin/appointments/${ids.Bea}/reschedule`).set(CSRF).send({ date: TUESDAY, timeSlot: '15:00' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    await Appointment.collection.updateOne({ _id: new mongoose.Types.ObjectId(ids.Bea) }, { $set: { rescheduledAt: new Date('2026-11-17T01:30:00.000Z') } });
    const notice = await Notification.findOne({ appointmentId: ids.Bea, kind: 'rescheduled' }).lean();
    assert.equal(notice?.status, 'sent', JSON.stringify(notice));

    await at(TUESDAY_6AM);
    const text = (await agenda(), sends().at(-1).body.text);
    assert.match(text, /Ana Ruiz · \+58 414-111-1111 _\(quizá no le llegó el recordatorio\)_/);
    assert.match(text, /Bea Gil · \+58 414-222-2222 _\(la moviste tú\)_/);
    assert.match(text, /5 citas: 0 confirmadas, 5 por revisar/, 'a move she did not ask for is checked');

    // Wednesday, reminders off: nobody was asked, so nobody «no respondió».
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminders': false } });
    await bookAt(NOW_ISO, { timeSlot: '10:00', clientName: 'Hilda Paz', clientPhone: '04148888888' });
    await Appointment.updateOne({ clientName: 'Hilda Paz' }, { $set: { date: '2026-11-18' } });
    await at('2026-11-18T10:00:00.000Z');
    await agenda();
    assert.match(sends().at(-1).body.text, /Hilda Paz · \+58 414-888-8888 _\(recordatorios apagados\)_/);
  });

  it('refuses calls without the secret', async () => {
    assert.equal((await request(app).get('/api/cron/agenda')).status, 401);
  });
});

describe('WhatsApp health check (every 5 minutes)', () => {
  const health = () => request(app).get('/api/cron/whatsapp-health').set('Authorization', `Bearer ${SECRET}`);
  const reconnects = () => state.calls.filter((c) => c.path.startsWith('/instance/connect/')).length;

  it('200 while WhatsApp is open; 503 when Evolution does not answer or waits for the QR', async () => {
    const ok = await health();
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.connection, 'open');

    state.connection = 'down';
    const down = await health();
    assert.equal(down.status, 503);
    assert.equal(down.body.connection, 'unreachable');

    state.connection = 'connecting';
    assert.equal((await health()).status, 503);
    assert.equal(reconnects(), 0, 'never asks for a new QR while she may be scanning one');
  });

  it('a dropped session is asked to connect again, at most every 30 minutes', async () => {
    state.connection = 'close';
    const back = await health();
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual([back.body.connection, back.body.reconnect], ['open', 'reconnected']);

    // Really unlinked: the try only brings a QR, so it stays red and the scheduler emails.
    await at('2026-11-16T15:00:00.000Z');
    Object.assign(state, { connection: 'close', reconnectsTo: 'qr' });
    const tried = await health();
    assert.equal(tried.status, 503);
    assert.equal(tried.body.reconnect, 'tried');
    await at('2026-11-16T15:05:00.000Z');
    assert.equal((await health()).body.reconnect, 'waiting');
    assert.equal(reconnects(), 2);
    await at('2026-11-16T15:31:00.000Z');
    assert.equal((await health()).body.reconnect, 'tried');
    assert.equal(reconnects(), 3);
  });

  it('fails only the first hour of an outage, so cron-job.org emails without turning the check off', async () => {
    Object.assign(state, { connection: 'connecting' });
    const first = await health();
    assert.equal(first.status, 503);
    assert.equal(first.body.alert, true);
    assert.equal(first.body.downSince, NOW_ISO);
    await at('2026-11-16T14:55:00.000Z');
    assert.equal((await health()).status, 503);
    await at('2026-11-16T15:01:00.000Z');
    const later = await health();
    assert.equal(later.status, 200);
    assert.deepEqual([later.body.ok, later.body.alert, later.body.downSince], [false, false, NOW_ISO]);

    // Back up: the outage is over, and the next one alerts again.
    state.connection = 'open';
    assert.equal((await health()).status, 200);
    await at('2026-11-16T18:00:00.000Z');
    state.connection = 'down';
    const next = await health();
    assert.equal(next.status, 503);
    assert.equal(next.body.downSince, '2026-11-16T18:00:00.000Z');
  });

  it('stays quiet when WhatsApp is off on purpose, and refuses calls without the secret', async () => {
    const { getSettingsDoc } = await import('../services/settings.service.js');
    const { Settings } = await import('../models/index.js');
    await getSettingsDoc();
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.whatsappEnabled': false } });
    state.connection = 'close';
    const res = await health();
    assert.equal(res.status, 200);
    assert.equal(res.body.skipped, 'disabled');
    assert.equal((await request(app).get('/api/cron/whatsapp-health')).status, 401);
  });
});
