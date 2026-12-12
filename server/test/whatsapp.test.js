import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, SATURDAY, booking, resetData, startTestApp, stopTestApp } from './helpers.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
let app;

// ---------- fake Evolution API ----------
// sendError / stateError: 'timeout' (the abort fired), 'reset' (cut after it left), 'refused' (never left).
// sendHang / stateHang: no answer until the caller's timeout aborts. *AdvanceMs: the call «takes»
// that long on the injectable clock (a slow host, without waiting for real). sendDelayMs: the
// answer comes after that much real time, unless the caller's timeout aborts first.
const EVO_DEFAULTS = {
  calls: [],
  state: 'open',
  sendStatus: 201,
  sendBody: null,
  instanceExists: true,
  sendError: null,
  stateError: null,
  sendHang: false,
  stateHang: false,
  sendAdvanceMs: 0,
  stateAdvanceMs: 0,
  sendDelayMs: 0,
};
const evo = { ...EVO_DEFAULTS };
const realFetch = globalThis.fetch;

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function networkError(kind) {
  if (kind === 'timeout') return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const code = kind === 'refused' ? 'ECONNREFUSED' : 'ECONNRESET';
  return new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
}

/** Never answers: rejects like fetch does when the caller's AbortSignal.timeout fires. */
function hang(signal) {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/** Resolves after `ms` of real time; rejects like fetch if the caller's AbortSignal fires first. */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

async function advanceClock(ms) {
  if (!ms) return;
  const { currentInstant, setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(new Date(currentInstant().getTime() + ms).toISOString());
}

async function fakeFetch(url, init = {}) {
  const u = String(url);
  if (!u.startsWith(EVO)) return realFetch(url, init);
  const path = u.slice(EVO.length);
  const body = init.body ? JSON.parse(init.body) : null;
  evo.calls.push({ method: init.method, path, body, headers: init.headers });
  if (init.headers?.apikey !== 'evo-key') return json(401, { response: { message: ['Unauthorized'] } });
  if (path.startsWith('/message/sendText/') || path.startsWith('/message/sendMedia/')) {
    await advanceClock(evo.sendAdvanceMs);
    if (evo.sendDelayMs) await delay(evo.sendDelayMs, init.signal);
    if (evo.sendHang) return hang(init.signal);
    if (evo.sendError) throw networkError(evo.sendError);
    if (evo.sendStatus !== 201) return json(evo.sendStatus, evo.sendBody || { response: { message: ['Connection Closed'] } });
    return json(201, { key: { id: `MSG${evo.calls.length}` }, status: 'PENDING' });
  }
  if (path.startsWith('/instance/connectionState/')) {
    await advanceClock(evo.stateAdvanceMs);
    if (evo.stateHang) return hang(init.signal);
    if (evo.stateError) throw networkError(evo.stateError);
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

const sends = () => evo.calls.filter((c) => c.path.startsWith('/message/sendText/') || c.path.startsWith('/message/sendMedia/'));
/** Text of a send: the message itself, or the caption of the ticket image. */
const textOf = (call) => call.body.text ?? call.body.caption;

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
  Object.assign(evo, { ...EVO_DEFAULTS, calls: [] });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = `${EVO}/`;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(NOW_ISO);
  // These suites were written for the reminder «1 hour before» and plain-text confirmations; the
  // evening reminder and the QR ticket image (the defaults since 2026-12-10) have their own suite.
  await useLegacyPrefs();
});

async function useLegacyPrefs() {
  const { getSettingsDoc } = await import('../services/settings.service.js');
  const { Settings } = await import('../models/index.js');
  await getSettingsDoc();
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.ticketImage': false } });
}

const book = (body) => request(app).post('/api/appointments').set(CSRF).send(body);
const moveAsClient = (id, timeSlot, date = SATURDAY) =>
  request(app).patch(`/api/appointments/${id}/reschedule`).set(CSRF).send({ phone: '04141234567', date, timeSlot });
/** The counters of a «Enviar» answer (it also says its scope and date). */
const pick = ({ sent, failed, skipped, remaining }) => ({ sent, failed, skipped, remaining });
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
    const res = await book(booking());
    assert.equal(res.body.whatsapp, 'off', 'never promised: it will not go out');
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
    assert.doesNotMatch(sends()[0].body.text, /antes para recordártela/, 'no promise of a reminder that never comes');
    await at('2026-11-21T13:10:00.000Z'); // 50 min left, booked 10 min ago
    assert.equal((await cron()).body.remindersQueued, 0);
  });

  it('rebuilds the reminder when it goes out late, and drops it when too late', async () => {
    await book(booking()); // Saturday 10:30, booked on Monday
    await backdate();
    const { Notification } = await import('../models/index.js');
    await at('2026-11-21T13:30:00.000Z'); // 09:30
    evo.state = 'close'; // the phone is unlinked: the reminder waits in the outbox
    assert.equal((await cron()).body.remindersQueued, 1);
    let n = await Notification.findOne({ kind: 'reminder' }).lean();
    assert.match(n.text, /\*1 hora\*/);
    assert.equal(n.expiresAt.toISOString(), '2026-11-21T14:21:00.000Z', 'useless with less than 10 minutes left');

    evo.state = 'open';
    evo.calls = [];
    await at('2026-11-21T13:55:00.000Z'); // 09:55: 35 minutes left
    assert.equal((await cron()).body.sent, 1);
    const sent = sends()[0].body.text;
    assert.match(sent, /Tu cita es en \*35 minutos\*/);
    assert.match(sent, /Hoy a las \*10:30 a\. m\.\*/);
    n = await Notification.findOne({ kind: 'reminder' }).lean();
    assert.equal(n.text, sent, 'the panel shows what was really sent');

    // A reminder still waiting with 5 minutes left (e.g. stored before expiresAt was moved) is dropped.
    await Notification.updateOne({ _id: n._id }, { $set: { status: 'failed', attempts: 1, expiresAt: new Date('2026-11-21T14:30:00.000Z') } });
    evo.calls = [];
    await at('2026-11-21T14:25:00.000Z');
    const run = await cron();
    assert.equal(run.body.skipped, 1, JSON.stringify(run.body));
    assert.equal(sends().length, 0);
    assert.equal((await Notification.findById(n._id).lean()).status, 'skipped');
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

  it('keeps the promise of the confirmation whatever the seconds of each check', async () => {
    await at('2026-11-21T13:00:45.000Z'); // Saturday 09:00:45: exactly 1 h 30 min of notice
    const res = await book(booking());
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await backdate('2026-11-21T13:00:45.000Z');
    assert.match(sends()[0].body.text, /antes para recordártela/);
    evo.calls = [];
    await at('2026-11-21T13:33:10.000Z');
    assert.equal((await cron()).body.remindersQueued, 1, 'the promised reminder is queued');
    assert.match(sends()[0].body.text, /Tu cita es en/);
  });

  it('a reminder first queued with exactly 10 minutes left still goes out', async () => {
    await book(booking()); // Saturday 10:30, booked on Monday
    await backdate();
    evo.calls = [];
    await at('2026-11-21T14:20:30.000Z'); // 10:20:30 (e.g. the earlier runs were dropped)
    const run = await cron();
    assert.equal(run.body.remindersQueued, 1, JSON.stringify(run.body));
    assert.equal(run.body.sent, 1);
    assert.match(sends()[0].body.text, /Tu cita es en \*10 minutos\*/);
  });

  it('after an outage the confirmation goes before the reminder, without promising a past reminder', async () => {
    await at('2026-11-21T12:30:00.000Z'); // Saturday 08:30
    evo.state = 'close';
    assert.equal((await book(booking())).body.whatsapp, 'queued');
    await backdate('2026-11-21T12:30:00.000Z');
    await at('2026-11-21T13:33:00.000Z'); // 09:33: the reminder is due, WhatsApp still down
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.equal(sends().length, 0);

    evo.state = 'open';
    await at('2026-11-21T13:53:00.000Z'); // 09:53: back
    assert.equal((await cron()).body.sent, 2);
    const [first, second] = sends();
    assert.match(first.body.text, /quedó \*confirmada\*/);
    assert.doesNotMatch(first.body.text, /antes para recordártela/, 'the reminder moment is already past');
    assert.match(second.body.text, /Tu cita es en \*35 minutos\*/);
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
    // Same length as the secret, but bytes outside ASCII: still a plain 401, never a crash.
    const accented = await request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${'é'.repeat(SECRET.length)}`);
    assert.equal(accented.status, 401);
    process.env.CRON_SECRET = 'corto';
    assert.equal((await request(app).get('/api/cron/whatsapp').set('Authorization', 'Bearer corto')).status, 401, 'short secrets never work');
  });

  it('answers 503 while Evolution is asleep or linking, so the scheduler tries again', async () => {
    evo.stateError = 'refused';
    let run = await cron();
    assert.equal(run.status, 503);
    assert.equal(run.body.connection, 'unreachable');
    evo.stateError = null;
    evo.state = 'connecting';
    assert.equal((await cron()).status, 503);
    evo.state = 'close';
    run = await cron();
    assert.equal(run.status, 200);
    assert.equal(run.body.connection, 'close');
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

describe('«Últimos mensajes» in the panel', () => {
  it('shows the latest sent first and hides messages that never went out because she cancelled', async () => {
    const { Notification } = await import('../models/index.js');
    const agent = await loginAgent();

    // Booked while WhatsApp could not send: her confirmation waits. Then she cancels.
    evo.sendError = 'refused';
    const res = await book(booking({ clientName: 'Cancela Antes', clientPhone: '04141239999' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const cancelled = await agent.patch(`/api/admin/appointments/${res.body.appointment.id}/cancel`).set(CSRF);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    evo.sendError = null;
    const pending = await Notification.findOne({ kind: 'confirmation', clientName: 'Cancela Antes' }).lean();
    assert.notEqual(pending.status, 'sent');

    // Queued two days ago and sent just now, against one queued and sent yesterday.
    const old = await Notification.create({ key: 'test:old', kind: 'test', clientName: 'Viejo Recién', phone: '584141110001', text: 'a', status: 'sent', sentAt: new Date('2026-11-16T15:00:00.000Z'), expiresAt: new Date('2026-11-30T00:00:00.000Z') });
    const yesterday = await Notification.create({ key: 'test:yesterday', kind: 'test', clientName: 'Ayer Ayer', phone: '584141110002', text: 'b', status: 'sent', sentAt: new Date('2026-11-15T15:00:00.000Z'), expiresAt: new Date('2026-11-30T00:00:00.000Z') });
    await Notification.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date('2026-11-14T15:00:00.000Z') } });
    await Notification.collection.updateOne({ _id: yesterday._id }, { $set: { createdAt: new Date('2026-11-15T14:59:00.000Z') } });

    const { recent } = (await agent.get('/api/admin/whatsapp')).body;
    const ids = recent.map((m) => m.id);
    assert.ok(!ids.includes(String(pending._id)), 'never sent, appointment cancelled: hidden');
    const overview = (await agent.get('/api/admin/whatsapp')).body;
    assert.ok(!overview.pending.some((m) => m.id === String(pending._id)), 'not «pending» either');
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, overview.stats.pending);
    assert.ok(!overview.pending.some((m) => m.clientName === 'Cancela Antes' && m.kind !== 'cancelled'));
    assert.ok(recent.some((m) => m.kind === 'cancelled' && m.clientName === 'Cancela Antes'), 'the «cancelada» notice stays');
    assert.ok(ids.indexOf(String(old._id)) < ids.indexOf(String(yesterday._id)), 'sent later shows first, even if queued earlier');
  });
});

describe('delivery: never twice, never too slow', () => {
  it('a send that timed out is never resent by itself, only with «Reintentar»', async () => {
    evo.sendError = 'timeout';
    const res = await book(booking());
    assert.equal(res.status, 201);
    assert.equal(res.body.whatsapp, 'off', 'never «on its way»: the job will not send it');
    const { Notification } = await import('../models/index.js');
    let n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'failed');
    assert.equal(n.uncertain, true);
    assert.equal(n.attempts, 1, 'one real send, so the panel never shows «4 intentos»');
    assert.match(n.lastError, /No sabemos si llegó/);

    evo.sendError = null;
    assert.equal((await cron()).body.sent, 0);
    assert.equal(sends().length, 1, 'it may have arrived: no automatic resend');

    const agent = await loginAgent();
    const overview = await agent.get('/api/admin/whatsapp');
    assert.equal(overview.body.recent.find((m) => m.id === String(n._id)).uncertain, true);
    const retried = await agent.post(`/api/admin/whatsapp/messages/${n._id}/retry`).set(CSRF);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(retried.body.message.status, 'sent');
    assert.equal(retried.body.message.uncertain, false);
    assert.equal(retried.body.message.attempts, 2);
    assert.equal(sends().length, 2);
  });

  it('tells the salon when it cannot know whether its manual booking was confirmed', async () => {
    evo.sendError = 'timeout';
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '10:00', clientName: 'Luisa Ríos', clientPhone: '04121112233',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.whatsapp, 'unknown');
  });

  it('a slow but healthy WhatsApp inside a booking is not cut short', async () => {
    evo.sendDelayMs = 4_500; // answers in 4.5 s (a small free host)
    const res = await book(booking());
    assert.equal(res.body.whatsapp, 'sent');
    const { Notification } = await import('../models/index.js');
    const n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'sent');
    assert.equal(n.uncertain, false);
  });

  it('a cut connection is just as uncertain, while one that never connected is retried', async () => {
    const { Notification } = await import('../models/index.js');
    evo.sendError = 'reset';
    await book(booking());
    let n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.uncertain, true);
    assert.equal(n.attempts, 1);

    evo.sendError = 'refused';
    const res = await book(booking({ timeSlot: '14:00', clientPhone: '04247654321' }));
    assert.equal(res.body.whatsapp, 'queued', 'the job will send it');
    n = await Notification.findOne({ kind: 'confirmation', phone: '584247654321' }).lean();
    assert.equal(n.status, 'failed');
    assert.equal(n.uncertain, false);
    assert.equal(n.attempts, 1);
    evo.sendError = null;
    evo.calls = [];
    assert.equal((await cron()).body.sent, 1);
    assert.equal(sends()[0].body.number, '584247654321');
  });

  it('a message left «sending» by a run that died is not resent', async () => {
    evo.state = 'close';
    await book(booking());
    const { Notification } = await import('../models/index.js');
    const n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'pending');
    await Notification.updateOne({ _id: n._id }, { $set: { status: 'sending', attempts: 1, lockedUntil: new Date('2026-11-16T13:58:00.000Z') } });

    evo.state = 'open';
    const run = await cron();
    assert.equal(run.body.sent, 0);
    assert.equal(sends().length, 0);
    const after = await Notification.findById(n._id).lean();
    assert.equal(after.status, 'failed');
    assert.equal(after.uncertain, true);
    assert.equal(after.attempts, 1);
    assert.match(after.lastError, /No sabemos si llegó/);
    assert.equal((await cron()).body.sent, 0, 'still never resent by itself');
  });

  it('a DB error before the send hands the message back: it goes out later, never «No sabemos si llegó»', async () => {
    const { Appointment, Notification } = await import('../models/index.js');
    const realFindById = Appointment.findById;
    // Fails the next `times` lookups, then works again.
    const failLookups = (times) => {
      let left = times;
      Appointment.findById = function findById(...args) {
        if (left > 0) {
          left -= 1;
          throw new Error('MongoNetworkError: connection reset');
        }
        return realFindById.apply(this, args);
      };
    };
    try {
      // Inside the booking: the lookup notifyAppointment makes works, the one in deliver fails.
      let calls = 0;
      Appointment.findById = function findById(...args) {
        calls += 1;
        if (calls === 2) throw new Error('MongoNetworkError: connection reset');
        return realFindById.apply(this, args);
      };
      const res = await book(booking());
      assert.equal(res.status, 201);
      assert.equal(res.body.whatsapp, 'queued');
      assert.equal(sends().length, 0);
      let n = await Notification.findOne({ kind: 'confirmation' }).lean();
      assert.equal(n.status, 'pending');
      assert.equal(n.attempts, 0);
      assert.equal(n.uncertain, false);

      // In the job: one bad message does not end the run for the others.
      Appointment.findById = realFindById;
      evo.state = 'close';
      assert.equal((await book(booking({ timeSlot: '14:00', clientPhone: '04247654321' }))).body.whatsapp, 'queued');
      evo.state = 'open';
      failLookups(1);
      const run = await cron();
      assert.equal(run.body.failed, 1, JSON.stringify(run.body));
      assert.equal(run.body.sent, 1);
      Appointment.findById = realFindById;
      assert.equal((await cron()).body.sent, 1, 'sent by the next run');
      assert.equal(sends().length, 2);
      for (n of await Notification.find({ kind: 'confirmation' }).lean()) {
        assert.equal(n.status, 'sent');
        assert.equal(n.uncertain, false);
        assert.equal(n.attempts, 1);
      }
    } finally {
      Appointment.findById = realFindById;
    }
  });

  it('the job starts no send it cannot finish before its deadline', async () => {
    evo.state = 'close';
    const slots = ['09:00', '10:30', '14:00', '16:00'];
    for (const [i, timeSlot] of slots.entries()) {
      const res = await book(booking({ timeSlot, clientPhone: `0414111000${i}` }));
      assert.equal(res.body.whatsapp, 'queued');
    }
    evo.state = 'open';
    evo.sendAdvanceMs = 4_000; // a slow host: each send takes 4 s
    let run = await cron();
    assert.equal(run.status, 200);
    assert.equal(run.body.sent, 2, JSON.stringify(run.body)); // at 8 s only 5 s are left: stop
    assert.equal(sends().length, 2);
    const { Notification } = await import('../models/index.js');
    assert.equal(await Notification.countDocuments({ status: 'pending' }), 2);
    run = await cron();
    assert.equal(run.body.sent, 2, 'the next run takes them');
  });

  it('never starts a send it cannot wait for: it stays for the next run', async () => {
    evo.state = 'close';
    await book(booking());
    evo.state = 'open';
    evo.stateAdvanceMs = 9_500; // the connection check «took» 9.5 s: 3.5 s left
    let run = await cron();
    assert.equal(run.body.sent + run.body.failed, 0, JSON.stringify(run.body));
    assert.equal(sends().length, 0);
    const { Notification } = await import('../models/index.js');
    let n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'pending');
    assert.equal(n.attempts, 0);

    // 5.5 s left and a host that answers in 2.5 s: the send gets at least 4 s and goes out.
    evo.stateAdvanceMs = 7_500;
    evo.sendDelayMs = 2_500;
    run = await cron();
    assert.equal(run.body.sent, 1, JSON.stringify(run.body));
    n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.status, 'sent');
    assert.equal(n.uncertain, false);
  });

  it('never sends a confirmation after the appointment started', async () => {
    await at('2026-11-21T13:55:00.000Z'); // Saturday 09:55: a walk-in for 10:00
    evo.stateHang = true; // the quick look misses: the job has to send it
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '10:00', clientName: 'Luisa Ríos', clientPhone: '04121112233',
    });
    assert.equal(res.body.whatsapp, 'queued');
    const { Notification } = await import('../models/index.js');
    const n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.expiresAt.toISOString(), '2026-11-21T14:00:00.000Z', 'never past the start');

    evo.stateHang = false;
    await at('2026-11-21T14:13:00.000Z'); // 10:13
    assert.equal((await cron()).body.sent, 0);
    // One stored before the expiry was capped at the start is dropped when it is claimed.
    await Notification.updateOne({ _id: n._id }, { $set: { expiresAt: new Date('2026-11-21T14:25:00.000Z') } });
    const run = await cron();
    assert.equal(run.body.skipped, 1, JSON.stringify(run.body));
    assert.equal(sends().length, 0);
  });

  it('a booking does not wait for a sleeping WhatsApp: the job sends it later', async () => {
    evo.stateHang = true;
    const started = Date.now();
    const res = await book(booking());
    const took = Date.now() - started;
    assert.equal(res.status, 201);
    assert.equal(res.body.whatsapp, 'queued');
    assert.ok(took < 3_000, `answered in ${took} ms`);
    assert.equal(sends().length, 0);
    const { Notification } = await import('../models/index.js');
    assert.equal((await Notification.findOne({ kind: 'confirmation' }).lean()).status, 'pending');

    evo.stateHang = false;
    assert.equal((await cron()).body.sent, 1);
  });

  it('sends to the number the salon corrected, with her current name', async () => {
    evo.state = 'close';
    await book(booking());
    const agent = await loginAgent();
    const { Client, Notification } = await import('../models/index.js');
    const client = await Client.findOne({ phone: '584141234567' }).lean();
    const fixed = await agent.patch(`/api/admin/clients/${client._id}`).set(CSRF).send({ name: 'Anabel Ruiz', phone: '0414 765 4321' });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));

    evo.state = 'open';
    assert.equal((await cron()).body.sent, 1);
    const [call] = sends();
    assert.equal(call.body.number, '584147654321');
    assert.match(call.body.text, /¡Hola, Anabel!/);
    const n = await Notification.findOne({ kind: 'confirmation' }).lean();
    assert.equal(n.phone, '584147654321');
    assert.equal(n.clientName, 'Anabel Ruiz');
  });
});

/** Notices this number already got today (sent ones, as the cap counts them). */
async function priorNotices(count, phone = '584141234567') {
  const { Notification } = await import('../models/index.js');
  await Notification.insertMany(
    Array.from({ length: count }, (_, i) => ({
      key: `old:${phone}:${i}`,
      kind: i % 2 ? 'rescheduled' : 'cancelled',
      phone,
      text: 'x',
      status: 'sent',
      expiresAt: new Date(NOW_ISO),
    })),
  );
}

describe('abuse limits', () => {
  it('stops notices to one number after 6 in a day, and the panel shows it', async () => {
    const { Notification } = await import('../models/index.js');
    await priorNotices(6);
    const res = await book(booking());
    assert.equal(res.status, 201);
    assert.equal(res.body.whatsapp, 'off');
    assert.equal(sends().length, 0);
    const withheld = await Notification.find({ kind: 'confirmation' }).lean();
    assert.equal(withheld.length, 1);
    assert.equal(withheld[0].status, 'skipped');
    assert.match(withheld[0].lastError, /6 avisos en 24 horas/);
    assert.equal((await cron()).body.sent, 0);

    const other = await book(booking({ timeSlot: '14:00', clientPhone: '04247654321' }));
    assert.equal(other.body.whatsapp, 'sent', 'other numbers are not affected');
  });

  it('the salon\'s own notices always go out, even past the cap', async () => {
    await priorNotices(6);
    const agent = await loginAgent();
    const created = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '10:00', clientName: 'Ana Ruiz', clientPhone: '04141234567',
    });
    assert.equal(created.body.whatsapp, 'sent');
    const moved = await agent.patch(`/api/admin/appointments/${created.body.appointment.id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot: '16:00' });
    assert.equal(moved.body.whatsapp, 'sent');
    const cancelled = await agent.patch(`/api/admin/appointments/${created.body.appointment.id}/cancel`).set(CSRF);
    assert.equal(cancelled.body.whatsapp, 'sent');
    assert.equal(sends().length, 3);
  });

  it('a number past the cap gets no reminders either', async () => {
    await book(booking()); // Saturday 10:30, booked on Monday: its confirmation is notice 1
    await backdate();
    await priorNotices(5);
    evo.calls = [];
    await at('2026-11-21T13:30:00.000Z');
    const run = await cron();
    assert.equal(run.body.remindersQueued, 0, JSON.stringify(run.body));
    assert.equal(sends().length, 0);
    const { Notification } = await import('../models/index.js');
    const reminder = await Notification.findOne({ kind: 'reminder' }).lean();
    assert.equal(reminder.status, 'skipped', 'the panel shows it was withheld');
    assert.equal((await cron()).body.remindersQueued, 0);
  });

  it('the salon\'s own notices do not use up the cap: the reminder they promised still goes out', async () => {
    const agent = await loginAgent();
    const create = (timeSlot, clientName) => agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot, clientName, clientPhone: '04141234567',
    });
    const move = (id, timeSlot) => agent.patch(`/api/admin/appointments/${id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot });
    // Shared family phone: the salon books mother and daughter, then rearranges both twice.
    const mother = (await create('10:30', 'Ana Ruiz')).body.appointment.id;
    const daughter = (await create('14:00', 'Sofía Ruiz')).body.appointment.id;
    for (const [id, slot] of [[mother, '16:00'], [daughter, '17:00'], [mother, '10:30'], [daughter, '14:00']]) {
      assert.equal((await move(id, slot)).body.whatsapp, 'sent');
    }
    assert.equal(sends().length, 6);
    const { Appointment, Notification } = await import('../models/index.js');
    await Appointment.collection.updateMany({}, { $set: { createdAt: new Date(NOW_ISO), rescheduledAt: new Date(NOW_ISO) } });
    evo.calls = [];
    await at('2026-11-21T13:33:00.000Z'); // Saturday 09:33
    const run = await cron();
    assert.equal(run.body.remindersQueued, 1, JSON.stringify(run.body));
    assert.equal(sends().length, 1);
    const reminder = await Notification.findOne({ kind: 'reminder' }).lean();
    assert.equal(reminder.status, 'sent');
  });

  it('notices at the same moment never get past the cap together', async () => {
    const agent = await loginAgent();
    delete process.env.EVOLUTION_API_URL; // the appointments are booked without WhatsApp
    const ids = [];
    for (const timeSlot of ['06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']) {
      const res = await agent.post('/api/admin/appointments').set(CSRF).send({
        serviceKey: 'manicura', date: SATURDAY, timeSlot, clientName: 'Ana Ruiz', clientPhone: '04141234567',
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      ids.push(res.body.appointment.id);
    }
    process.env.EVOLUTION_API_URL = EVO;
    const results = await Promise.all(ids.map((id) => request(app).patch(`/api/appointments/${id}/cancel`).set(CSRF).send({ phone: '04141234567' })));
    for (const res of results) assert.equal(res.status, 200, JSON.stringify(res.body));
    // Under a race it may send fewer, never more.
    assert.ok(sends().length <= 6, `${sends().length} sends`);
  });

  it('lets the client move her appointment 3 times; then she writes to the salon', async () => {
    const created = (await book(booking())).body.appointment;
    for (const slot of ['14:00', '10:30', '14:00']) {
      const moved = await moveAsClient(created.id, slot);
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
    }
    const fourth = await moveAsClient(created.id, '10:30');
    assert.equal(fourth.status, 422);
    assert.equal(fourth.body.code, 'RESCHEDULE_LIMIT');
    assert.match(fourth.body.error, /escríbenos por WhatsApp/);

    const agent = await loginAgent();
    const bySalon = await agent.patch(`/api/admin/appointments/${created.id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot: '16:00' });
    assert.equal(bySalon.status, 200, 'the salon has no cap');
  });

  it('the salon\'s moves do not use up the client\'s 3 moves', async () => {
    const created = (await book(booking())).body.appointment;
    const agent = await loginAgent();
    for (const slot of ['14:00', '16:00', '14:00']) {
      const moved = await agent.patch(`/api/admin/appointments/${created.id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot: slot });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
    }
    for (const slot of ['10:30', '16:00', '10:30']) {
      const moved = await moveAsClient(created.id, slot);
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
    }
    assert.equal((await moveAsClient(created.id, '14:00')).body.code, 'RESCHEDULE_LIMIT');
  });

  it('limits operations per phone, not only per IP, and failed attempts never lock her out', async () => {
    process.env.ENFORCE_RATE_LIMIT = '1';
    try {
      const cancel = (id, phone = '04141234567') => request(app).patch(`/api/appointments/${id}/cancel`).set(CSRF).send({ phone });
      let created = await book(booking());
      assert.equal(created.status, 201);
      // Someone with her number and made-up ids: every attempt fails, and none counts.
      for (let i = 0; i < 6; i += 1) assert.equal((await cancel('0123456789abcdef01234567')).status, 404);
      assert.equal((await cancel(created.body.appointment.id)).status, 200, 'her own cancel still works');

      // Six bookings that went through in an hour: the seventh with that number waits.
      for (let i = 0; i < 5; i += 1) {
        created = await book(booking());
        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal((await cancel(created.body.appointment.id)).status, 200);
      }
      const limited = await book(booking());
      assert.equal(limited.status, 429);
      assert.match(limited.body.error, /este número/);
      assert.equal((await book(booking({ clientPhone: '04247654321' }))).status, 201, 'another number is not affected');
    } finally {
      delete process.env.ENFORCE_RATE_LIMIT;
    }
  });

  it('one WhatsApp account has one count, however it is typed; numbers stay stored as typed', async () => {
    const { phoneField } = await import('../../shared/schemas.js');
    // Stored as typed, as before: appointments and clients saved earlier keep matching.
    assert.equal(phoneField.parse('+54 9 11 1234 5678'), '5491112345678');
    const res = await book(booking({ clientPhone: '+54 9 11 1234 5678' }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(sends()[0].body.number, '5491112345678');
    const mine = await request(app).get(`/api/appointments/by-phone/${encodeURIComponent('+54 9 11 1234 5678')}`);
    assert.equal(mine.body.appointments.length, 1, 'her own number finds her appointment');
    const cancelled = await request(app).patch(`/api/appointments/${res.body.appointment.id}/cancel`).set(CSRF).send({ phone: '+54 9 11 1234 5678' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

    // The limits see one account: active appointments...
    for (const timeSlot of ['09:00', '14:00', '16:00']) {
      assert.equal((await book(booking({ timeSlot, clientPhone: '+54 9 11 1234 5678' }))).status, 201);
    }
    const fourth = await book(booking({ date: '2026-11-23', timeSlot: '09:00', clientPhone: '+54 11 1234 5678' }));
    assert.equal(fourth.status, 422);
    assert.equal(fourth.body.code, 'MAX_ACTIVE_REACHED');
    // ...and notices.
    await resetData();
    evo.calls = [];
    await priorNotices(6, '541112345678');
    const capped = await book(booking({ clientPhone: '+54 9 11 1234 5678' }));
    assert.equal(capped.status, 201);
    assert.equal(capped.body.whatsapp, 'off');
    assert.equal(sends().length, 0);
  });

  it('a burst of bookings at the same moment gets past no per-phone limit', async () => {
    process.env.ENFORCE_RATE_LIMIT = '1';
    try {
      const slots = [];
      for (const date of [SATURDAY, '2026-11-23', '2026-11-24']) {
        for (const timeSlot of ['09:00', '11:00', '14:00', '16:00']) slots.push({ date, timeSlot });
      }
      const results = await Promise.all(slots.map((slot) => book(booking({ ...slot, clientPhone: '04141234567' }))));
      const created = results.filter((r) => r.status === 201);
      assert.ok(created.length >= 1 && created.length <= 3, results.map((r) => `${r.status}:${r.body.code || ''}`).join(','));
      for (const r of results.filter((x) => x.status !== 201)) assert.ok(['MAX_ACTIVE_REACHED', 'RATE_LIMITED'].includes(r.body.code), JSON.stringify(r.body));
      const { Appointment } = await import('../models/index.js');
      assert.equal(await Appointment.countDocuments({ clientPhone: '584141234567' }), created.length, 'the extra ones are taken back');
      assert.ok(sends().length <= 3);
    } finally {
      delete process.env.ENFORCE_RATE_LIMIT;
    }
  });

  it('operations with one number at the same moment never get past the per-phone limit', async () => {
    const agent = await loginAgent();
    delete process.env.EVOLUTION_API_URL;
    const ids = [];
    for (const timeSlot of ['06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00']) {
      const res = await agent.post('/api/admin/appointments').set(CSRF).send({
        serviceKey: 'manicura', date: SATURDAY, timeSlot, clientName: 'Ana Ruiz', clientPhone: '04141234567',
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      ids.push(res.body.appointment.id);
    }
    process.env.ENFORCE_RATE_LIMIT = '1';
    try {
      const results = await Promise.all(ids.map((id) => request(app).patch(`/api/appointments/${id}/cancel`).set(CSRF).send({ phone: '04141234567' })));
      assert.equal(results.filter((r) => r.status === 200).length, 6, results.map((r) => r.status).join(','));
      assert.equal(results.filter((r) => r.status === 429).length, 2);
    } finally {
      delete process.env.ENFORCE_RATE_LIMIT;
    }
  });

  it('an appointment whose confirmation the cap withheld gets no reminder either', async () => {
    await book(booking()); // Saturday 10:30, booked on Monday
    await backdate();
    const { Notification } = await import('../models/index.js');
    // As the recount leaves it when a burst of bookings went past the cap.
    await Notification.updateOne(
      { kind: 'confirmation' },
      { $set: { status: 'skipped', lastError: 'No se envió: este número ya recibió 6 avisos en 24 horas (límite contra abusos).' } },
    );
    // The cap's 24 h are over: only the withheld confirmation holds the reminder back.
    await Notification.collection.updateMany({}, { $set: { createdAt: new Date(NOW_ISO) } });
    evo.calls = [];
    await at('2026-11-21T13:30:00.000Z');
    const run = await cron();
    assert.equal(run.body.remindersQueued, 0, JSON.stringify(run.body));
    assert.equal(sends().length, 0);
    const reminder = await Notification.findOne({ kind: 'reminder' }).lean();
    assert.equal(reminder.status, 'skipped');
    assert.match(reminder.lastError, /confirmación/);
    assert.equal((await cron()).body.remindersQueued, 0);
  });

  it('never puts a link in the greeting, and a domain is not a name', async () => {
    const { confirmationMessage, reminderMessage, SAMPLE_APPOINTMENT } = await import('../../shared/whatsapp-messages.js');
    const appointment = { ...SAMPLE_APPOINTMENT, clientName: 'Pago-nailsart.com Perez' };
    const text = confirmationMessage({ businessName: 'Nails Art', appointment });
    assert.match(text, /^¡Hola, Pago-nailsart! /);
    assert.ok(!text.includes('nailsart.com'));
    assert.ok(!reminderMessage({ businessName: 'Nails Art', appointment, today: appointment.date, minutesLeft: 60 }).includes('nailsart.com'));
    assert.match(confirmationMessage({ businessName: 'Nails Art', appointment: { ...SAMPLE_APPOINTMENT, clientName: '... Ruiz' } }), /^¡Hola! /);
    assert.match(confirmationMessage({ businessName: 'Nails Art', appointment: { ...SAMPLE_APPOINTMENT, clientName: 'Ma.José Pérez' } }), /^¡Hola, Ma! /);
    assert.match(confirmationMessage({ businessName: 'Nails Art', appointment: { ...SAMPLE_APPOINTMENT, clientName: 'M.ª José Pérez' } }), /^¡Hola, M\.ª! /);

    const domain = await book(booking({ clientName: 'evil.com' }));
    assert.equal(domain.status, 201, JSON.stringify(domain.body));
    assert.equal(domain.body.appointment.clientName, 'evil. com', 'stored so it can never be a link');
    assert.ok(!sends()[0].body.text.includes('evil.com'));

    const { createAppointmentSchema } = await import('../../shared/schemas.js');
    const base = booking();
    const accepted = {
      'Ma. José Pérez': 'Ma. José Pérez',
      'J. Pérez': 'J. Pérez',
      'Ana Ruiz': 'Ana Ruiz',
      // Names typed without the space keep working (also those already stored that way).
      'Ma.José Pérez': 'Ma. José Pérez',
      'J.R. Pérez': 'J. R. Pérez',
      'M.ª José Ruiz': 'M.ª José Ruiz',
    };
    for (const [name, stored] of Object.entries(accepted)) {
      const parsed = createAppointmentSchema.safeParse({ ...base, clientName: name });
      assert.equal(parsed.success, true, name);
      assert.equal(parsed.data.clientName, stored);
    }
    for (const name of ['evil.com', 'bit.ly Ana']) {
      const parsed = createAppointmentSchema.safeParse({ ...base, clientName: name });
      assert.ok(!parsed.success || !/[\p{L}\p{M}]\.[\p{L}\p{M}]/u.test(parsed.data.clientName), name);
    }
    assert.equal(createAppointmentSchema.safeParse({ ...base, clientName: 'Ana .Ruiz' }).success, false);
  });
});

// ---------- 2026-12-10: evening reminder, ticket image, templates and «Enviar todos» ----------

/** Reminder the evening before at 7 p.m. (2 hours before when booked after it), confirmation with the QR ticket. */
async function useDefaultPrefs({ sameDay = 120 } = {}) {
  const { Settings } = await import('../models/index.js');
  await Settings.updateOne(
    { key: 'main' },
    {
      $set: {
        'notifications.reminderMode': 'eveningBefore',
        'notifications.reminderTime': '19:00',
        'notifications.reminderMinutes': sameDay,
        'notifications.ticketImage': true,
      },
    },
  );
}

describe('evening reminder and QR ticket image', () => {
  it('confirms with the ticket as an image and reminds the evening before at 7 p.m.', async () => {
    await useDefaultPrefs();
    const res = await book(booking()); // Saturday 10:30, booked on Monday
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.whatsapp, 'sent');
    const [confirmation] = sends();
    assert.equal(confirmation.path, '/message/sendMedia/nails-art');
    assert.equal(confirmation.body.mediatype, 'image');
    assert.equal(confirmation.body.mimetype, 'image/png');
    assert.match(confirmation.body.media, /^[A-Za-z0-9+/]+=*$/, 'base64 without the data: prefix');
    const media = Buffer.from(confirmation.body.media, 'base64');
    assert.deepEqual(
      [media.readUInt32BE(16), media.readUInt32BE(20)],
      [1080, 1620],
      'the whole «Comprobante de cita» ticket, not the bare QR',
    );
    assert.equal(confirmation.body.fileName, `ticket-${res.body.appointment.bookingCode}.png`);
    assert.match(confirmation.body.caption, /quedó \*confirmada\*/);
    assert.match(confirmation.body.caption, /Te escribo la noche anterior para recordártela/);
    const { Notification } = await import('../models/index.js');
    assert.equal((await Notification.findOne({ kind: 'confirmation' }).lean()).withImage, true);

    await backdate();
    evo.calls = [];
    await at('2026-11-20T22:55:00.000Z'); // Friday 18:55 Caracas
    assert.equal((await cron()).body.remindersQueued, 0);
    await at('2026-11-20T23:03:00.000Z'); // Friday 19:03
    const run = await cron();
    assert.equal(run.body.remindersQueued, 1, JSON.stringify(run.body));
    assert.equal(run.body.sent, 1);
    const [reminder] = sends();
    assert.equal(reminder.path, '/message/sendText/nails-art', 'the reminder is text only');
    assert.match(reminder.body.text, /Te recordamos tu cita de \*mañana\*/);
    assert.match(reminder.body.text, /Mañana a las \*10:30 a\. m\.\*/);
    await at('2026-11-21T13:30:00.000Z'); // Saturday 09:30: no second reminder
    await cron();
    assert.equal(sends().length, 1);
  });

  it('booked after the evening: reminds 2 hours before', async () => {
    await useDefaultPrefs();
    const agent = await loginAgent();
    await at('2026-11-21T13:00:00.000Z'); // Saturday 09:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Luisa Ríos', clientPhone: '04121112233',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(textOf(sends()[0]), /Te escribo 2 horas antes para recordártela/);
    await backdate('2026-11-21T13:00:00.000Z');
    evo.calls = [];
    await at('2026-11-21T15:50:00.000Z'); // 11:50
    assert.equal((await cron()).body.remindersQueued, 0);
    await at('2026-11-21T16:03:00.000Z'); // 12:03
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /Tu cita es en/);
    assert.match(sends()[0].body.text, /Hoy a las \*2:00 p\. m\.\*/);
  });

  it('an 8 a.m. appointment booked after the evening gets no 6 a.m. reminder, and none is promised', async () => {
    await useDefaultPrefs();
    const agent = await loginAgent();
    await at('2026-11-21T00:00:00.000Z'); // Friday 20:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '08:00', clientName: 'Temprana Díaz', clientPhone: '04121112299',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.doesNotMatch(textOf(sends()[0]), /Te escribo/);
    await backdate('2026-11-21T00:00:00.000Z');
    evo.calls = [];
    for (const iso of ['2026-11-21T10:00:00.000Z', '2026-11-21T10:30:00.000Z', '2026-11-21T11:30:00.000Z']) {
      await at(iso);
      assert.equal((await cron()).body.remindersQueued, 0, iso);
    }
    assert.equal(sends().length, 0);
  });

  it('booked the evening before: her confirmation was the reminder, nothing more on the day itself', async () => {
    await useDefaultPrefs();
    const agent = await loginAgent();
    await at('2026-11-21T00:00:00.000Z'); // Friday 20:00, after the 7 p.m. reminders
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Noche Pérez', clientPhone: '04121112277',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.doesNotMatch(textOf(sends()[0]), /Te escribo/, 'no reminder is promised');
    await backdate('2026-11-21T00:00:00.000Z');
    evo.calls = [];
    // Saturday 12:03, when a same-day booking would get its «2 horas antes».
    for (const iso of ['2026-11-21T16:03:00.000Z', '2026-11-21T17:00:00.000Z']) {
      await at(iso);
      assert.equal((await cron()).body.remindersQueued, 0, iso);
    }
    assert.equal(sends().length, 0);
  });

  it('booked the evening before without a confirmation (switched off): she still gets the reminder', async () => {
    await useDefaultPrefs();
    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.confirmations': false } });
    const agent = await loginAgent();
    await at('2026-11-21T00:00:00.000Z'); // Friday 20:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Sinaviso Pérez', clientPhone: '04121112266',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(sends().length, 0, 'no confirmation');
    await backdate('2026-11-21T00:00:00.000Z');
    await at('2026-11-21T16:03:00.000Z'); // Saturday 12:03
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /Hoy a las \*2:00 p\. m\.\*/);
  });

  it('Tiago\'s panel (7 p.m., 1 h 30 on the day): booked the same day, reminded 1 h 30 before', async () => {
    await useDefaultPrefs({ sameDay: 90 });
    const agent = await loginAgent();
    await at('2026-11-21T13:00:00.000Z'); // Saturday 09:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Hoy Mismo', clientPhone: '04121112255',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(textOf(sends()[0]), /Te escribo 1 hora y 30 minutos antes para recordártela/);
    await backdate('2026-11-21T13:00:00.000Z');
    evo.calls = [];
    await at('2026-11-21T16:20:00.000Z'); // 12:20: 1 h 40 left
    assert.equal((await cron()).body.remindersQueued, 0);
    await at('2026-11-21T16:33:00.000Z'); // 12:33: 1 h 27 left
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /Hoy a las \*2:00 p\. m\.\*/);
  });

  it('Tiago\'s panel: an appointment for tomorrow is reminded at 7 p.m. today, and not again 1 h 30 before', async () => {
    await useDefaultPrefs({ sameDay: 90 });
    const res = await book(booking()); // Saturday 10:30, booked on Monday
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(textOf(sends()[0]), /Te escribo la noche anterior para recordártela/);
    await backdate();
    evo.calls = [];
    await at('2026-11-20T23:03:00.000Z'); // Friday 19:03
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /Te recordamos tu cita de \*mañana\*/);
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03, 1 h 27 before
    assert.equal((await cron()).body.remindersQueued, 0);
    assert.equal(sends().length, 1);
  });

  it('switched to «la noche anterior» after 7 p.m.: tomorrow\'s reminders go out at the next run', async () => {
    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.reminderMinutes': 90 } });
    const res = await book(booking()); // Saturday 10:30, booked on Monday
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await backdate();
    evo.calls = [];
    await at('2026-11-20T23:03:00.000Z'); // Friday 19:03, «un rato antes»: nothing tonight
    assert.equal((await cron()).body.remindersQueued, 0);
    await useDefaultPrefs({ sameDay: 90 });
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.match(sends()[0].body.text, /Te recordamos tu cita de \*mañana\*/);
  });

  it('the same-day reminder of the evening mode is never more than 3 hours before', async () => {
    await useDefaultPrefs({ sameDay: 1440 }); // left over from «un rato antes: 1 día antes»
    const agent = await loginAgent();
    await at('2026-11-21T12:00:00.000Z'); // Saturday 08:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '16:00', clientName: 'Tope Tres', clientPhone: '04121112244',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(textOf(sends()[0]), /Te escribo 3 horas antes para recordártela/);
    await backdate('2026-11-21T12:00:00.000Z');
    evo.calls = [];
    await at('2026-11-21T15:50:00.000Z'); // 11:50
    assert.equal((await cron()).body.remindersQueued, 0);
    await at('2026-11-21T17:03:00.000Z'); // 13:03
    assert.equal((await cron()).body.remindersQueued, 1);
  });

  it('the settings accept the evening mode and its hour, and refuse anything else', async () => {
    const agent = await loginAgent();
    const ok = await agent
      .put('/api/settings')
      .set(CSRF)
      .send({ notifications: { reminderMode: 'eveningBefore', reminderTime: '20:00', reminderMinutes: 1440 } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.settings.notifications.reminderTime, '20:00');
    assert.equal(ok.body.settings.notifications.reminderMinutes, 1440);
    for (const bad of [{ reminderMode: 'never' }, { reminderTime: '03:00' }, { reminderTime: '19:15' }]) {
      assert.equal((await agent.put('/api/settings').set(CSRF).send({ notifications: bad })).status, 422, JSON.stringify(bad));
    }
  });
});

describe('message templates Karen writes', () => {
  it('fills the fields, keeps unknown ones, drops empty lines, and saves each template on its own', async () => {
    const agent = await loginAgent();
    const template = 'Hola {nombre} 💅\n\nTu cita: {fecha} a las {hora}\nCódigo {codigo}\n\n{antes}\n\n{recordatorio}\n\n{desconocido}';
    const saved = await agent.put('/api/settings').set(CSRF).send({ notifications: { templates: { confirmation: `  ${template}\r\n` } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.settings.notifications.templates.confirmation, template);
    const other = await agent
      .put('/api/settings')
      .set(CSRF)
      .send({ notifications: { templates: { reminder: 'Recordatorio {nombre}: {cuando} {hora} ({falta})' } } });
    assert.equal(other.body.settings.notifications.templates.confirmation, template, 'saving one never wipes the others');

    const res = await book(booking());
    assert.equal(res.status, 201);
    assert.equal(
      sends()[0].body.text,
      `Hola Ana 💅\n\nTu cita: Sábado, 21 de noviembre a las 10:30 a. m.\nCódigo ${res.body.appointment.bookingCode}\n\n🔔 Te escribo 1 hora antes para recordártela.\n\n{desconocido}`,
    );

    await backdate();
    evo.calls = [];
    await at('2026-11-21T13:30:00.000Z'); // Saturday 09:30
    await cron();
    assert.equal(sends()[0].body.text, 'Recordatorio Ana: hoy 10:30 a. m. (1 hora)');

    const tooLong = await agent.put('/api/settings').set(CSRF).send({ notifications: { templates: { cancelled: 'x'.repeat(1001) } } });
    assert.equal(tooLong.status, 422);

    const restored = await agent.put('/api/settings').set(CSRF).send({ notifications: { templates: { confirmation: '' } } });
    assert.equal(restored.body.settings.notifications.templates.confirmation, '');
    evo.calls = [];
    await at(NOW_ISO);
    await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    assert.match(sends()[0].body.text, /quedó \*confirmada\*/, 'empty: the original text again');
  });

  it('a value is never read as a field, and the greeting survives a missing name', async () => {
    const { renderTemplate } = await import('../../shared/whatsapp-messages.js');
    assert.equal(renderTemplate('¡Hola, {nombre}! {servicio}', { nombre: '', servicio: '{nombre}' }), '¡Hola! {nombre}');
  });
});

describe('«Enviar todos los pendientes»', () => {
  it('sends what waits, also a confirmation that expired under the old 6-hour rule, and shows the details', async () => {
    const { Notification } = await import('../models/index.js');
    evo.state = 'close'; // WhatsApp down when they booked
    const first = await book(booking());
    const second = await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    assert.equal(first.body.whatsapp, 'queued');
    assert.equal(second.body.whatsapp, 'queued');
    // Expired while nothing ran the job, but her appointment is still ahead.
    await Notification.updateOne({ clientName: 'Bea Luna' }, { $set: { expiresAt: new Date('2026-11-16T13:00:00.000Z') } });

    const agent = await loginAgent();
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, 2);
    const closed = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.equal(closed.status, 409, JSON.stringify(closed.body));

    evo.state = 'open';
    const overview = await agent.get('/api/admin/whatsapp');
    assert.equal(overview.body.stats.pending, 2);
    assert.equal(overview.body.pending.length, 2);
    const row = overview.body.pending.find((m) => m.clientName === 'Bea Luna');
    assert.equal(row.sendable, true);
    assert.equal(row.expired, false);
    assert.equal(row.appointment.date, SATURDAY);
    assert.equal(row.appointment.timeSlot, '14:00');
    assert.match(row.appointment.serviceName, /Manicura/i);
    assert.equal(row.appointment.bookingCode, second.body.appointment.bookingCode);
    assert.equal(row.appointment.status, 'confirmed');

    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.deepEqual(pick(sent.body), { sent: 2, failed: 0, skipped: 0, remaining: 0 });
    assert.equal(sends().length, 2);
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, 0);
  });

  it('never sends one whose appointment already started, nor one that may have arrived', async () => {
    const { Notification } = await import('../models/index.js');
    evo.state = 'close';
    await book(booking());
    await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    await Notification.updateOne({ clientName: 'Bea Luna' }, { $set: { status: 'failed', uncertain: true, attempts: 1 } });
    evo.state = 'open';
    await at('2026-11-21T15:00:00.000Z'); // Saturday 11:00: the 10:30 one already started
    const agent = await loginAgent();
    const overview = await agent.get('/api/admin/whatsapp');
    assert.equal(overview.body.stats.pending, 0);
    const ana = overview.body.recent.find((m) => m.clientName === 'Ana Ruiz');
    assert.equal(ana.expired, true, 'shown as «no se envió a tiempo», not as pending');
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.deepEqual(pick(sent.body), { sent: 0, failed: 0, skipped: 0, remaining: 0 });
    assert.equal(sends().length, 0);
  });

  it('never sends a kind Karen switched off after it was queued', async () => {
    evo.state = 'close';
    await book(booking());
    evo.state = 'open';
    const agent = await loginAgent();
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, 1);
    const off = await agent.put('/api/settings').set(CSRF).send({ notifications: { confirmations: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, 0);
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.deepEqual(pick(sent.body), { sent: 0, failed: 0, skipped: 0, remaining: 0 });
    assert.equal(sends().length, 0);
  });
  it('«Enviar los de mañana» (the default) sends only tomorrow\'s: her reminder now, not next week\'s confirmations', async () => {
    const { Settings } = await import('../models/index.js');
    // Tiago's panel on 2026-12-11: «un rato antes · 1 h 30», so nothing went out at 7 p.m.
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.reminderMinutes': 90 } });
    const tomorrowOne = await book(booking()); // Saturday 10:30, booked on Monday
    assert.equal(tomorrowOne.body.whatsapp, 'sent');
    evo.state = 'close'; // WhatsApp down: next week's confirmation waits
    const later = await book(booking({ date: '2026-11-25', timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    assert.equal(later.status, 201, JSON.stringify(later.body));
    assert.equal(later.body.whatsapp, 'queued');
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20

    const agent = await loginAgent();
    const summary = (await agent.get('/api/admin/whatsapp/pending')).body;
    assert.equal(summary.count, 1, 'only Bea\'s confirmation is queued');
    assert.deepEqual(summary.tomorrow, { date: SATURDAY, count: 1, otherDates: ['2026-11-25'] });
    assert.deepEqual((await agent.get('/api/admin/whatsapp')).body.tomorrow, summary.tomorrow);

    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.deepEqual(pick(sent.body), { sent: 1, failed: 0, skipped: 0, remaining: 0 });
    assert.equal(sent.body.scope, 'tomorrow');
    assert.equal(sends().length, 1);
    assert.match(textOf(sends()[0]), /Te recordamos tu cita de \*mañana\*/);
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.count, 1, 'Bea\'s confirmation still waits');

    // Pressed again: nothing twice. The job later does not repeat her reminder 1 h 30 before either.
    evo.calls = [];
    assert.deepEqual(pick((await agent.post('/api/admin/whatsapp/send-pending').set(CSRF)).body), { sent: 0, failed: 0, skipped: 0, remaining: 0 });
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03
    await cron();
    assert.equal(sends().filter((c) => /recordamos|Tu cita es en/.test(textOf(c))).length, 0);
  });

  it('«Enviar los de mañana» with her confirmation still waiting: the confirmation goes, not a reminder too', async () => {
    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.reminderMinutes': 90 } });
    evo.state = 'close';
    const res = await book(booking()); // Saturday 10:30, WhatsApp down: her confirmation waits
    assert.equal(res.body.whatsapp, 'queued');
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const agent = await loginAgent();
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.tomorrow.count, 1, 'only the confirmation');
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'tomorrow', date: SATURDAY });
    assert.deepEqual(pick(sent.body), { sent: 1, failed: 0, skipped: 0, remaining: 0 });
    assert.match(textOf(sends()[0]), /quedó \*confirmada\*/);
    assert.match(textOf(sends()[0]), /Te escribo 1 hora y 30 minutos antes/);
    // Her promised reminder still comes, 1 h 30 before.
    evo.calls = [];
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03
    assert.equal((await cron()).body.remindersQueued, 1);
  });

  it('«Enviar los de mañana» refuses when the day changed since the button showed it', async () => {
    await book(booking());
    await backdate();
    await at('2026-11-21T04:01:00.000Z'); // Saturday 00:01: «mañana» is now Sunday
    const agent = await loginAgent();
    evo.calls = [];
    const res = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'tomorrow', date: SATURDAY });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'DATE_CHANGED');
    assert.equal(sends().length, 0);
  });

  it('«Enviar los de mañana» skips one who booked tonight and already got her confirmation', async () => {
    const agent = await loginAgent();
    await at('2026-11-21T00:00:00.000Z'); // Friday 20:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Noche Pérez', clientPhone: '04121112277',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await backdate('2026-11-21T00:00:00.000Z');
    await at('2026-11-21T00:20:00.000Z');
    assert.equal((await agent.get('/api/admin/whatsapp/pending')).body.tomorrow.count, 0);
    evo.calls = [];
    assert.equal((await agent.post('/api/admin/whatsapp/send-pending').set(CSRF)).body.sent, 0);
    assert.equal(sends().length, 0);
  });
});
