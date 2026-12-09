import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, SATURDAY, booking, resetData, startTestApp, stopTestApp } from './helpers.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
let app;

// ---------- fake Evolution API ----------
const evo = { calls: [], state: 'open', sendStatus: 201, sendBody: null, instanceExists: true };
const realFetch = globalThis.fetch;

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeFetch(url, init = {}) {
  const u = String(url);
  if (!u.startsWith(EVO)) return realFetch(url, init);
  const path = u.slice(EVO.length);
  const body = init.body ? JSON.parse(init.body) : null;
  evo.calls.push({ method: init.method, path, body, headers: init.headers });
  if (init.headers?.apikey !== 'evo-key') return json(401, { response: { message: ['Unauthorized'] } });
  if (path.startsWith('/message/sendText/')) {
    if (evo.sendStatus !== 201) return json(evo.sendStatus, evo.sendBody || { response: { message: ['Connection Closed'] } });
    return json(201, { key: { id: `MSG${evo.calls.length}` }, status: 'PENDING' });
  }
  if (path.startsWith('/instance/connectionState/')) {
    if (!evo.instanceExists) return json(404, { response: { message: ['The "nails-art" instance does not exist'] } });
    return json(200, { instance: { instanceName: 'nails-art', state: evo.state } });
  }
  if (path === '/instance/create') {
    evo.instanceExists = true;
    evo.state = 'connecting';
    return json(201, { instance: { instanceName: body.instanceName }, qrcode: { base64: 'data:image/png;base64,QUJD', pairingCode: 'ABCD1234' } });
  }
  if (path.startsWith('/instance/connect/')) return json(200, { base64: 'QUJD', pairingCode: 'ZZZZ9999', count: 1 });
  if (path.startsWith('/instance/fetchInstances')) return json(200, [{ name: 'nails-art', ownerJid: '584140000000@s.whatsapp.net', profileName: 'Nails Art' }]);
  if (path.startsWith('/instance/logout/')) return json(200, { status: 'SUCCESS' });
  return json(404, { response: { message: ['not found'] } });
}

const sends = () => evo.calls.filter((c) => c.path.startsWith('/message/sendText/'));

before(async () => {
  app = await startTestApp();
  globalThis.fetch = fakeFetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ['CRON_SECRET', 'EVOLUTION_API_URL', 'EVOLUTION_API_KEY']) delete process.env[k];
  await stopTestApp();
});

beforeEach(async () => {
  await resetData();
  Object.assign(evo, { calls: [], state: 'open', sendStatus: 201, sendBody: null, instanceExists: true });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = `${EVO}/`;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(NOW_ISO);
});

const book = (body) => request(app).post('/api/appointments').set(CSRF).send(body);
const cron = () => request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`);

async function at(iso) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
}

/** Mongoose stamps createdAt with the real clock; pin it to the tests' «now» (Monday). */
async function backdate(iso = NOW_ISO) {
  const { Appointment } = await import('../models/index.js');
  await Appointment.collection.updateMany({}, { $set: { createdAt: new Date(iso) } });
}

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

describe('WhatsApp confirmation on booking', () => {
  it('sends the confirmation at once with name, service, date, time and code', async () => {
    const res = await book(booking());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.whatsapp, 'sent');
    const [call] = sends();
    assert.equal(call.method, 'POST');
    assert.equal(call.path, '/message/sendText/nails-art');
    assert.equal(call.headers.apikey, 'evo-key');
    assert.equal(call.body.number, '584141234567');
    assert.match(call.body.text, /¡Hola, Ana!/);
    assert.match(call.body.text, /confirmada/);
    assert.match(call.body.text, /Sábado, 21 de noviembre/);
    assert.match(call.body.text, /10:30 a\. m\./);
    assert.match(call.body.text, /Manicura/);
    assert.ok(call.body.text.includes(res.body.appointment.bookingCode));
    assert.match(call.body.text, /https:\/\/nails-art\.test\/\?citas=1/);
    assert.match(call.body.text, /1 hora antes/);
  });

  it('never fails the booking when WhatsApp is down, and the job retries later', async () => {
    evo.sendStatus = 500;
    const res = await book(booking());
    assert.equal(res.status, 201);
    assert.equal(res.body.whatsapp, 'queued');
    const { Notification } = await import('../models/index.js');
    let n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'failed');
    assert.equal(n.attempts, 1);

    evo.sendStatus = 201;
    const run = await cron();
    assert.equal(run.status, 200, JSON.stringify(run.body));
    assert.equal(run.body.sent, 1);
    n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'sent');
    assert.equal(sends().length, 2);
  });

  it('does nothing without Evolution variables or with the switch off', async () => {
    delete process.env.EVOLUTION_API_URL;
    const off = await book(booking());
    assert.equal(off.status, 201);
    assert.equal(off.body.whatsapp, 'off');
    assert.equal(evo.calls.length, 0);
    assert.deepEqual((await cron()).body, { ok: true, skipped: 'not_configured' });

    process.env.EVOLUTION_API_URL = EVO;
    const agent = await loginAgent();
    const saved = await agent.put('/api/settings').set(CSRF).send({ notifications: { confirmations: false } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.settings.notifications.confirmations, false);
    assert.equal(saved.body.settings.notifications.reminders, true);
    const second = await book(booking({ timeSlot: '14:00', clientPhone: '04247654321' }));
    assert.equal(second.body.whatsapp, 'off');
    assert.equal(sends().length, 0);

    const bad = await agent.put('/api/settings').set(CSRF).send({ notifications: { reminderMinutes: 45 } });
    assert.equal(bad.status, 422);
  });

  it('gives up at once on a number without WhatsApp', async () => {
    evo.sendStatus = 400;
    evo.sendBody = { status: 400, error: 'Bad Request', response: { message: [{ exists: false, jid: '584141234567@s.whatsapp.net', number: '584141234567' }] } };
    await book(booking());
    const { Notification, MAX } = await import('../models/index.js').then((m) => ({ ...m, MAX: 4 }));
    const n = await Notification.findOne({}).lean();
    assert.equal(n.status, 'failed');
    assert.equal(n.attempts, MAX);
    assert.match(n.lastError, /no tiene WhatsApp/);
    evo.sendStatus = 201;
    await cron();
    assert.equal(sends().length, 1, 'not retried');
  });
});

describe('reminder before the appointment', () => {
  it('goes out once, about an hour before, and never twice', async () => {
    await book(booking()); // Saturday 10:30, booked on Monday
    await backdate();
    evo.calls = [];

    await at('2026-11-21T12:00:00.000Z'); // 08:00 Caracas: 150 min left
    assert.equal((await cron()).body.remindersQueued, 0);

    await at('2026-11-21T13:30:00.000Z'); // 09:30: 60 min left
    const run = await cron();
    assert.equal(run.body.remindersQueued, 1, JSON.stringify(run.body));
    assert.equal(run.body.sent, 1);
    const [reminder] = sends();
    assert.match(reminder.body.text, /Tu cita es en \*1 hora\*/);
    assert.match(reminder.body.text, /Hoy a las \*10:30 a\. m\.\*/);

    await at('2026-11-21T13:40:00.000Z');
    assert.equal((await cron()).body.remindersQueued, 0);
    assert.equal(sends().length, 1, 'only one reminder');

    await at('2026-11-21T14:25:00.000Z'); // 5 min left: too late anyway
    await cron();
    assert.equal(sends().length, 1);
  });

  it('skips the reminder when she booked shortly before (the confirmation is enough)', async () => {
    await at('2026-11-21T13:00:00.000Z'); // Saturday 09:00
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '10:00', clientName: 'Luisa Ríos', clientPhone: '04121112233',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.whatsapp, 'sent');
    assert.match(sends()[0].body.text, /Te agendamos tu cita/);
    await at('2026-11-21T13:10:00.000Z'); // 50 min left, booked 10 min ago
    assert.equal((await cron()).body.remindersQueued, 0);
  });

  it('crosses midnight: an appointment early tomorrow is reminded tonight', async () => {
    await at('2026-11-21T03:30:00.000Z'); // Friday 23:30 Caracas
    const agent = await loginAgent();
    await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: '2026-11-21', timeSlot: '00:30', clientName: 'Noctámbula', clientPhone: '04121112234',
    });
    // Booked 60 min before: no reminder. Move the creation back to test the window itself.
    await backdate('2026-11-18T12:00:00Z');
    evo.calls = [];
    const run = await cron();
    assert.equal(run.body.remindersQueued, 1, JSON.stringify(run.body));
    assert.match(sends()[0].body.text, /Mañana a las \*12:30 a\. m\.\*/);
  });
});

describe('changes: reschedule and cancel', () => {
  it('tells her about a new time, re-arms the reminder for it, and drops stale messages', async () => {
    const created = (await book(booking())).body.appointment;
    const moved = await request(app).patch(`/api/appointments/${created.id}/reschedule`).set(CSRF).send({ phone: '04141234567', date: SATURDAY, timeSlot: '14:00' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.whatsapp, 'sent');
    const { Appointment } = await import('../models/index.js');
    await Appointment.collection.updateMany({}, { $set: { rescheduledAt: new Date(NOW_ISO) } });
    const text = sends().at(-1).body.text;
    assert.match(text, /reagendada/);
    assert.match(text, /~Sábado, 21 de noviembre, 10:30 a\. m\.~/);
    assert.match(text, /2:00 p\. m\./);
    assert.ok(text.includes(created.bookingCode));

    evo.calls = [];
    await at('2026-11-21T13:30:00.000Z'); // 09:30: an hour before the OLD time
    assert.equal((await cron()).body.remindersQueued, 0);
    await at('2026-11-21T17:00:00.000Z'); // 13:00: an hour before the new time
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /2:00 p\. m\./);
  });

  it('confirms a cancellation, and a queued reminder for it is never sent', async () => {
    const created = (await book(booking())).body.appointment;
    await backdate();
    await at('2026-11-21T13:30:00.000Z');
    evo.state = 'close'; // phone unlinked: the reminder waits in the outbox
    assert.equal((await cron()).body.remindersQueued, 1);
    evo.state = 'open';
    evo.calls = [];

    const cancelled = await request(app).patch(`/api/appointments/${created.id}/cancel`).set(CSRF).send({ phone: '04141234567' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.whatsapp, 'sent');
    assert.match(sends()[0].body.text, /quedó \*cancelada\*/);

    const run = await cron();
    assert.equal(run.body.sent, 0);
    assert.equal(run.body.skipped, 1);
    assert.equal(sends().length, 1, 'the reminder of a cancelled appointment never goes out');
  });

  it('the salon cancelling a time block or a past appointment sends nothing', async () => {
    const agent = await loginAgent();
    const block = await agent.post('/api/admin/time-blocks').set(CSRF).send({ date: SATURDAY, start: '13:00', end: '14:00', reason: 'Almuerzo' });
    const res = await agent.patch(`/api/admin/appointments/${block.body.block.id}/cancel`).set(CSRF);
    assert.equal(res.status, 200);
    assert.equal(res.body.whatsapp, 'off');
    assert.equal(sends().length, 0);
  });
});

describe('scheduled job and panel', () => {
  it('refuses calls without the secret', async () => {
    assert.equal((await request(app).get('/api/cron/whatsapp')).status, 401);
    assert.equal((await request(app).get('/api/cron/whatsapp').set('Authorization', 'Bearer otra-cosa-larga-12345678')).status, 401);
    process.env.CRON_SECRET = 'corto';
    assert.equal((await request(app).get('/api/cron/whatsapp').set('Authorization', 'Bearer corto')).status, 401, 'short secrets never work');
  });

  it('shows status, links a phone with a QR, sends a test and retries a failed message', async () => {
    const agent = await loginAgent();
    assert.equal((await request(app).get('/api/admin/whatsapp')).status, 401, 'admin only');

    evo.instanceExists = false;
    let overview = await agent.get('/api/admin/whatsapp');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.configured, true);
    assert.equal(overview.body.connection.state, 'missing');

    const connect = await agent.post('/api/admin/whatsapp/connect').set(CSRF);
    assert.equal(connect.status, 200, JSON.stringify(connect.body));
    assert.equal(connect.body.qr, 'data:image/png;base64,QUJD');
    assert.equal(connect.body.pairingCode, 'ABCD1234');
    assert.ok(evo.calls.some((c) => c.path === '/instance/create' && c.body.integration === 'WHATSAPP-BAILEYS'));

    evo.state = 'open';
    overview = await agent.get('/api/admin/whatsapp');
    assert.equal(overview.body.connection.state, 'open');
    assert.equal(overview.body.connection.number, '584140000000');

    const test = await agent.post('/api/admin/whatsapp/test').set(CSRF).send({ phone: '0414 765 4321' });
    assert.equal(test.status, 200, JSON.stringify(test.body));
    assert.equal(test.body.message.status, 'sent');
    assert.equal(sends().at(-1).body.number, '584147654321');

    evo.sendStatus = 500;
    await book(booking());
    overview = await agent.get('/api/admin/whatsapp');
    const failed = overview.body.recent.find((m) => m.status === 'failed');
    assert.ok(failed);
    assert.equal(overview.body.stats.failed24h, 1);
    assert.ok(!JSON.stringify(overview.body).includes('evo-key'), 'the key never leaves the server');

    evo.sendStatus = 201;
    const retried = await agent.post(`/api/admin/whatsapp/messages/${failed.id}/retry`).set(CSRF);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(retried.body.message.status, 'sent');
  });

  it('answers 503 on connect when the server has no Evolution variables', async () => {
    delete process.env.EVOLUTION_API_KEY;
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/whatsapp/connect').set(CSRF);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'WHATSAPP_NOT_CONFIGURED');
    assert.equal((await agent.get('/api/admin/whatsapp')).body.connection.state, 'not_configured');
  });
});
