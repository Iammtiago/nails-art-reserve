// «Enviar los de mañana» / «Enviar todos» (POST /api/admin/whatsapp/send-pending, scope tomorrow|all)
// against GET /pending and GET /whatsapp `tomorrow` { date, count, otherDates }: mixed pending items
// across dates, revivable expired messages, reminders off, WhatsApp disconnected, the day changing
// at midnight, pressing twice, the cron later the same night and the next day, and old clients.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, SATURDAY, booking, resetData, startTestApp, stopTestApp } from './helpers.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
const FRIDAY = '2026-11-20';
const SUNDAY = '2026-11-22';
const WEDNESDAY = '2026-11-25';
const THURSDAY = '2026-11-26';
let app;

// ---------- fake Evolution API ----------
const evo = { calls: [], state: 'open', stateError: null };
const realFetch = globalThis.fetch;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function fakeFetch(url, init = {}) {
  const u = String(url);
  if (!u.startsWith(EVO)) return realFetch(url, init);
  const path = u.slice(EVO.length);
  const body = init.body ? JSON.parse(init.body) : null;
  evo.calls.push({ method: init.method, path, body });
  if (init.headers?.apikey !== 'evo-key') return json(401, { response: { message: ['Unauthorized'] } });
  if (path.startsWith('/message/sendText/') || path.startsWith('/message/sendMedia/')) {
    return json(201, { key: { id: `MSG${evo.calls.length}` }, status: 'PENDING' });
  }
  if (path.startsWith('/instance/connectionState/')) {
    if (evo.stateError) throw new TypeError('fetch failed', { cause: Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    return json(200, { instance: { instanceName: 'nails-art', state: evo.state } });
  }
  if (path.startsWith('/instance/fetchInstances')) return json(200, [{ name: 'nails-art', ownerJid: '584140000000@s.whatsapp.net', profileName: 'Nails Art' }]);
  return json(404, { response: { message: ['not found'] } });
}

const sends = () => evo.calls.filter((c) => c.path.startsWith('/message/sendText/') || c.path.startsWith('/message/sendMedia/'));
const textOf = (call) => call.body.text ?? call.body.caption;
const numbers = () => sends().map((c) => c.body.number).sort();
const REMINDER = /Te recordamos tu cita|Tu cita es en|Hoy a las/;
const reminderSends = () => sends().filter((c) => REMINDER.test(textOf(c)));
const pick = ({ sent, failed, skipped, remaining }) => ({ sent, failed, skipped, remaining });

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
  Object.assign(evo, { calls: [], state: 'open', stateError: null });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = `${EVO}/`;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  await at(NOW_ISO);
  // Tiago's panel on 2026-12-11: «un rato antes · 1 h 30», plain-text confirmations.
  await setPrefs({ reminderMode: 'before', reminderMinutes: 90, ticketImage: false });
});

async function at(iso) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
}

async function setPrefs(values) {
  const { getSettingsDoc } = await import('../services/settings.service.js');
  const { Settings } = await import('../models/index.js');
  await getSettingsDoc();
  const $set = Object.fromEntries(Object.entries(values).map(([k, v]) => [`notifications.${k}`, v]));
  await Settings.updateOne({ key: 'main' }, { $set });
}

/** Mongoose stamps createdAt with the real clock; pin appointments (and their messages) to «now» of the test. */
async function backdate(iso = NOW_ISO) {
  const { Appointment, Notification } = await import('../models/index.js');
  await Appointment.collection.updateMany({}, { $set: { createdAt: new Date(iso) } });
  await Notification.collection.updateMany({}, { $set: { createdAt: new Date(iso) } });
}

const book = (body) => request(app).post('/api/appointments').set(CSRF).send(body);
const cron = () => request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`);

let agentCache = null;
async function loginAgent() {
  const agent = request.agent(app);
  const { AdminUser } = await import('../models/index.js');
  if (!(await AdminUser.exists({ username: 'tiago' }))) {
    const { hashPassword } = await import('../lib/password.js');
    await AdminUser.create({ username: 'tiago', passwordHash: await hashPassword('una-clave-muy-larga'), role: 'superadmin' });
  }
  const res = await agent.post('/api/auth/login').set(CSRF).send({ username: 'tiago', password: 'una-clave-muy-larga' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  agentCache = agent;
  return agent;
}

const pending = async (agent) => (await agent.get('/api/admin/whatsapp/pending')).body;
const sendTomorrow = (agent, body) => {
  const r = agent.post('/api/admin/whatsapp/send-pending').set(CSRF);
  return body === undefined ? r : r.send(body);
};

async function notifications(filter = {}) {
  const { Notification } = await import('../models/index.js');
  return Notification.find(filter).lean();
}

async function expire(filter, { createdDaysAgo } = {}) {
  const { Notification } = await import('../models/index.js');
  const $set = { expiresAt: new Date('2026-11-16T13:00:00.000Z') };
  if (createdDaysAgo) $set.createdAt = new Date(new Date(NOW_ISO).getTime() - createdDaysAgo * 24 * 3600 * 1000);
  await Notification.collection.updateMany(filter, { $set });
}

describe('«Enviar los de mañana»: count vs real sends with mixed pending items', () => {
  it('counts and sends only tomorrow\'s (reminder, waiting confirmation, cancel notice, revivable), otherDates lists the rest', async () => {
    // Monday: Ana gets her confirmation; then WhatsApp goes down for the rest.
    const ana = await book(booking()); // SAT 10:30
    assert.equal(ana.body.whatsapp, 'sent');
    evo.state = 'close';
    const bea = await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    const carla = await book(booking({ date: WEDNESDAY, timeSlot: '15:00', clientPhone: '04121110001', clientName: 'Carla Paz' }));
    const dora = await book(booking({ date: FRIDAY, timeSlot: '17:00', clientPhone: '04121110002', clientName: 'Dora Sol' }));
    const eva = await book(booking({ timeSlot: '16:00', clientPhone: '04121110003', clientName: 'Eva Mar' }));
    const fela = await book(booking({ timeSlot: '15:00', clientPhone: '04121110004', clientName: 'Fela Rio' }));
    const gina = await book(booking({ date: THURSDAY, timeSlot: '10:30', clientPhone: '04121110005', clientName: 'Gina Luz' }));
    for (const r of [bea, carla, dora, eva, fela, gina]) {
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.whatsapp, 'queued');
    }
    const cancelled = await request(app).patch(`/api/appointments/${eva.body.appointment.id}/cancel`).set(CSRF).send({ phone: '04121110003' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    await backdate();
    // Fela's (tomorrow) and Gina's (Thursday) expired under the old 6-hour rule: revivable.
    await expire({ clientName: { $in: ['Fela Rio', 'Gina Luz'] } });
    evo.state = 'open';
    await at('2026-11-20T19:00:00.000Z'); // Friday 15:00

    const agent = await loginAgent();
    const summary = await pending(agent);
    // Ana's reminder + Bea's confirmation + Eva's cancel notice + Fela's revivable confirmation.
    assert.deepEqual(summary.tomorrow, { date: SATURDAY, count: 4, otherDates: [FRIDAY, WEDNESDAY, THURSDAY] });
    assert.equal(summary.count, 6, 'Bea, Carla, Dora, Eva (cancel), Fela, Gina');
    assert.deepEqual((await agent.get('/api/admin/whatsapp')).body.tomorrow, summary.tomorrow);

    evo.calls = [];
    const res = await sendTomorrow(agent, { scope: 'tomorrow', date: SATURDAY });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.sent, summary.tomorrow.count, 'tomorrow.count is what the button really sends');
    assert.equal(res.body.remaining, 0);
    assert.equal(res.body.scope, 'tomorrow');
    assert.equal(res.body.date, SATURDAY);
    assert.deepEqual(numbers(), ['584121110003', '584121110004', '584141234567', '584247654321']);
    const byNumber = Object.fromEntries(sends().map((c) => [c.body.number, textOf(c)]));
    assert.match(byNumber['584141234567'], /Te recordamos tu cita de \*mañana\*/);
    assert.match(byNumber['584247654321'], /quedó \*confirmada\*/);
    assert.match(byNumber['584121110003'], /quedó \*cancelada\*/);
    assert.match(byNumber['584121110004'], /quedó \*confirmada\*/);

    const afterSend = await pending(agent);
    assert.deepEqual(afterSend.tomorrow.otherDates, [FRIDAY, WEDNESDAY, THURSDAY]);
    assert.equal(afterSend.count, 3, 'Carla, Dora and Gina untouched');
    const gina1 = (await notifications({ clientName: 'Gina Luz' }))[0];
    assert.ok(new Date(gina1.expiresAt) < new Date('2026-11-20T19:00:00.000Z'), 'Thursday\'s revivable was not revived by «mañana»');

    // «Enviar todos» then sends the rest, Thursday's revivable included.
    evo.calls = [];
    const all = await sendTomorrow(agent, { scope: 'all' });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.equal(all.body.scope, 'all');
    assert.equal(all.body.date, null);
    assert.equal(all.body.sent, 3);
    assert.deepEqual(numbers(), ['584121110001', '584121110002', '584121110005']);
    assert.deepEqual((await pending(agent)).tomorrow.otherDates, []);
    // Right after «mañana» answered remaining: 0, the button must not offer more for Saturday
    // (Bea's and Fela's confirmations, just sent, promised the reminder 1 h 30 before).
    assert.equal(afterSend.tomorrow.count, 0, 'tomorrow.count right after «Enviar los de mañana» answered remaining 0');
    void carla; void dora; void gina;
  });

  it('a tomorrow appointment moved from next week: only the change notice goes, the promised reminder comes the day itself', async () => {
    const res = await book(booking({ date: WEDNESDAY, timeSlot: '14:00' }));
    assert.equal(res.body.whatsapp, 'sent');
    evo.state = 'close';
    const moved = await request(app)
      .patch(`/api/appointments/${res.body.appointment.id}/reschedule`)
      .set(CSRF)
      .send({ phone: '04141234567', date: SATURDAY, timeSlot: '14:00' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    evo.state = 'open';
    await backdate();
    const { Appointment } = await import('../models/index.js');
    await Appointment.collection.updateMany({}, { $set: { rescheduledAt: new Date(NOW_ISO) } });
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20

    const agent = await loginAgent();
    const summary = await pending(agent);
    assert.deepEqual(summary.tomorrow, { date: SATURDAY, count: 1, otherDates: [] });
    evo.calls = [];
    const sent = await sendTomorrow(agent, { date: SATURDAY });
    assert.equal(sent.body.sent, 1);
    assert.equal(sends().length, 1);
    assert.equal(reminderSends().length, 0, 'the change notice, not a reminder too');
    assert.match(textOf(sends()[0]), /1 hora y 30 minutos antes/);

    evo.calls = [];
    await at('2026-11-21T16:33:00.000Z'); // Saturday 12:33, 1 h 27 before 14:00
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.equal(reminderSends().length, 1);
  });
});

describe('«Enviar los de mañana»: pressing twice and the cron afterwards', () => {
  it('pressed twice right after sending her waiting confirmation: no reminder minutes later, the promised one comes 1 h 30 before', async () => {
    evo.state = 'close';
    const res = await book(booking()); // SAT 10:30, confirmation waits
    assert.equal(res.body.whatsapp, 'queued');
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const agent = await loginAgent();
    evo.calls = [];
    const first = await sendTomorrow(agent, { scope: 'tomorrow', date: SATURDAY });
    assert.deepEqual(pick(first.body), { sent: 1, failed: 0, skipped: 0, remaining: 0 });
    assert.match(textOf(sends()[0]), /Te escribo 1 hora y 30 minutos antes/);

    await at('2026-11-21T00:25:00.000Z'); // Friday 20:25: Karen presses again
    const observed = {};
    observed.countShownAfterFirstPress = (await pending(agent)).tomorrow.count;
    evo.calls = [];
    const second = await sendTomorrow(agent, { scope: 'tomorrow', date: SATURDAY });
    observed.secondPressSent = second.body.sent;
    observed.remindersAt2025 = reminderSends().length;
    evo.calls = [];
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03
    await cron();
    observed.remindersAt0903Saturday = reminderSends().length;
    // Nothing more tonight (her confirmation just went, promising «1 hora y 30 minutos antes»);
    // that promised reminder arrives Saturday 09:00.
    assert.deepEqual(observed, { countShownAfterFirstPress: 0, secondPressSent: 0, remindersAt2025: 0, remindersAt0903Saturday: 1 });
  });

  it('pressed twice after her reminder went: nothing twice, and the cron tonight and tomorrow send no duplicate', async () => {
    const res = await book(booking()); // SAT 10:30, confirmation sent Monday
    assert.equal(res.body.whatsapp, 'sent');
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const agent = await loginAgent();
    assert.equal((await pending(agent)).tomorrow.count, 1);
    evo.calls = [];
    assert.equal((await sendTomorrow(agent)).body.sent, 1);
    assert.equal(reminderSends().length, 1);
    assert.equal((await pending(agent)).tomorrow.count, 0);
    assert.deepEqual(pick((await sendTomorrow(agent)).body), { sent: 0, failed: 0, skipped: 0, remaining: 0 });
    for (const iso of ['2026-11-21T00:30:00.000Z', '2026-11-21T03:50:00.000Z', '2026-11-21T13:03:00.000Z', '2026-11-21T14:00:00.000Z']) {
      await at(iso);
      await cron();
    }
    assert.equal(sends().length, 1, 'one reminder in all');
    assert.equal((await notifications({ kind: 'reminder' })).length, 1);
  });

  it('evening mode, pressed at 18:00 (before the 7 p.m. reminder): the 19:00 job and Saturday\'s add nothing', async () => {
    await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: 60 });
    await book(booking());
    await backdate();
    await at('2026-11-20T22:00:00.000Z'); // Friday 18:00
    const agent = await loginAgent();
    assert.equal((await pending(agent)).tomorrow.count, 1);
    evo.calls = [];
    assert.equal((await sendTomorrow(agent, { date: SATURDAY })).body.sent, 1);
    for (const iso of ['2026-11-20T23:03:00.000Z', '2026-11-21T00:03:00.000Z', '2026-11-21T13:33:00.000Z']) {
      await at(iso);
      assert.equal((await cron()).body.remindersQueued, 0, iso);
    }
    assert.equal(sends().length, 1);
  });

  it('evening mode, pressed at 18:00 with her confirmation waiting: only the confirmation, the 7 p.m. reminder still comes', async () => {
    await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: 60 });
    evo.state = 'close';
    await book(booking());
    evo.state = 'open';
    await backdate();
    await at('2026-11-20T22:00:00.000Z'); // Friday 18:00
    const agent = await loginAgent();
    assert.equal((await pending(agent)).tomorrow.count, 1);
    evo.calls = [];
    assert.deepEqual(pick((await sendTomorrow(agent, { date: SATURDAY })).body), { sent: 1, failed: 0, skipped: 0, remaining: 0 });
    assert.match(textOf(sends()[0]), /la noche anterior/);
    evo.calls = [];
    await at('2026-11-20T23:03:00.000Z'); // Friday 19:03
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.equal(reminderSends().length, 1);
    await at('2026-11-21T13:33:00.000Z'); // Saturday 09:33
    assert.equal((await cron()).body.remindersQueued, 0);
    assert.equal(sends().length, 1);
  });

  it('booked tonight (confirmation sent) in «un rato antes» mode: skipped tonight, but her reminder 1 h 30 before still arrives', async () => {
    const agent = await loginAgent();
    await at('2026-11-21T00:00:00.000Z'); // Friday 20:00
    const res = await agent.post('/api/admin/appointments').set(CSRF).send({
      serviceKey: 'manicura', date: SATURDAY, timeSlot: '14:00', clientName: 'Noche Pérez', clientPhone: '04121112277',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(textOf(sends()[0]), /1 hora y 30 minutos antes/);
    await backdate('2026-11-21T00:00:00.000Z');
    await at('2026-11-21T00:20:00.000Z');
    assert.equal((await pending(agent)).tomorrow.count, 0);
    evo.calls = [];
    assert.equal((await sendTomorrow(agent)).body.sent, 0);
    await at('2026-11-21T16:33:00.000Z'); // Saturday 12:33
    assert.equal((await cron()).body.remindersQueued, 1);
    assert.equal(reminderSends().length, 1);
  });

  it('reminder sent by the button, then she moves to another time tomorrow: the new time gets its own reminder, the old one is not resent', async () => {
    await book(booking()); // SAT 10:30
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const agent = await loginAgent();
    assert.equal((await sendTomorrow(agent)).body.sent, 1);
    await at('2026-11-21T00:40:00.000Z');
    const { Appointment } = await import('../models/index.js');
    const a = await Appointment.findOne({ clientName: 'Ana Ruiz' }).lean();
    const moved = await request(app)
      .patch(`/api/appointments/${a._id}/reschedule`)
      .set(CSRF)
      .send({ phone: '04141234567', date: SATURDAY, timeSlot: '16:00' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    // Mongoose/real clock may stamp rescheduledAt: pin it to the move (Friday 20:40).
    await Appointment.collection.updateMany({}, { $set: { rescheduledAt: new Date('2026-11-21T00:40:00.000Z') } });
    evo.calls = [];
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03
    await cron();
    assert.equal(reminderSends().length, 0);
    await at('2026-11-21T18:33:00.000Z'); // Saturday 14:33, 1 h 27 before 16:00
    await cron();
    assert.equal(reminderSends().length, 1);
    assert.match(textOf(reminderSends()[0]), /4:00 p\. m\./);
  });
});

describe('«Enviar los de mañana»: refusals and switches', () => {
  it('WhatsApp disconnected (close, connecting, unreachable): 409 and nothing is queued or sent', async () => {
    await book(booking());
    await backdate();
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    const before = (await pending(agent)).tomorrow;
    assert.equal(before.count, 1);
    for (const setup of [() => (evo.state = 'close'), () => (evo.state = 'connecting'), () => { evo.state = 'open'; evo.stateError = true; }]) {
      setup();
      evo.calls = [];
      for (const body of [undefined, { scope: 'tomorrow', date: SATURDAY }, { scope: 'all' }]) {
        const res = await sendTomorrow(agent, body);
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body.code, 'WHATSAPP_NOT_CONNECTED');
      }
      assert.equal(sends().length, 0);
      assert.equal((await notifications({ kind: 'reminder' })).length, 0, 'no reminder stored by a refused press');
      evo.stateError = null;
    }
    evo.state = 'open';
    assert.deepEqual((await pending(agent)).tomorrow, before);
    assert.equal((await sendTomorrow(agent)).body.sent, 1);
  });

  it('reminders switched off: the count leaves them out and only tomorrow\'s waiting notices go', async () => {
    await book(booking()); // Ana: confirmation sent, would get a reminder
    evo.state = 'close';
    await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    assert.equal((await pending(agent)).tomorrow.count, 2);
    const off = await agent.put('/api/settings').set(CSRF).send({ notifications: { reminders: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    const summary = await pending(agent);
    assert.equal(summary.tomorrow.count, 1);
    evo.calls = [];
    const res = await sendTomorrow(agent);
    assert.equal(res.body.sent, summary.tomorrow.count);
    assert.deepEqual(numbers(), ['584247654321']);
    assert.equal((await notifications({ kind: 'reminder' })).length, 0);
  });

  it('a reminder the cron already queued, then reminders switched off: neither counted nor sent', async () => {
    await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: 60 });
    await book(booking());
    await backdate();
    evo.state = 'close';
    await at('2026-11-20T23:03:00.000Z'); // 19:03: queued, WhatsApp down
    assert.equal((await cron()).body.remindersQueued, 1);
    evo.state = 'open';
    const agent = await loginAgent();
    assert.equal((await pending(agent)).tomorrow.count, 1);
    await agent.put('/api/settings').set(CSRF).send({ notifications: { reminders: false } });
    assert.equal((await pending(agent)).tomorrow.count, 0);
    evo.calls = [];
    assert.equal((await sendTomorrow(agent)).body.sent, 0);
    assert.equal(sends().length, 0);
  });

  it('WhatsApp switched off: 422 WHATSAPP_OFF, nothing queued', async () => {
    await book(booking());
    await backdate();
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    await agent.put('/api/settings').set(CSRF).send({ notifications: { whatsappEnabled: false } });
    evo.calls = [];
    const res = await sendTomorrow(agent);
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.code, 'WHATSAPP_OFF');
    assert.equal(sends().length, 0);
    assert.equal((await notifications({ kind: 'reminder' })).length, 0);
  });
});

describe('«Enviar los de mañana»: the day changing at midnight', () => {
  it('23:59 is still Saturday; 00:00 refuses the Saturday button, queues nothing; the page then shows Sunday', async () => {
    await book(booking()); // SAT 10:30
    evo.state = 'close';
    await book(booking({ timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' })); // confirmation waits
    evo.state = 'open';
    await backdate();
    const agent = await loginAgent();
    await at('2026-11-21T03:59:30.000Z'); // Friday 23:59:30
    const shown = (await pending(agent)).tomorrow;
    assert.deepEqual(shown, { date: SATURDAY, count: 2, otherDates: [] });

    await at('2026-11-21T04:00:00.000Z'); // Saturday 00:00:00
    evo.calls = [];
    const res = await sendTomorrow(agent, { scope: 'tomorrow', date: SATURDAY });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'DATE_CHANGED');
    assert.equal(sends().length, 0);
    assert.equal((await notifications({ kind: 'reminder' })).length, 0, 'the refused press stored no reminder');

    const now = (await pending(agent)).tomorrow;
    assert.equal(now.date, SUNDAY);
    assert.equal(now.count, 0);
    assert.deepEqual(now.otherDates, [SATURDAY], 'Bea\'s waiting confirmation is today\'s now');
    // The same press with the new date works and touches nothing of Saturday.
    const sunday = await sendTomorrow(agent, { scope: 'tomorrow', date: SUNDAY });
    assert.equal(sunday.status, 200, JSON.stringify(sunday.body));
    assert.equal(sunday.body.sent, 0);
    assert.equal(sunday.body.date, SUNDAY);
    assert.equal(sends().length, 0);
  });

  it('a date two days ahead, or yesterday, is refused; a malformed date is ignored', async () => {
    await book(booking());
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const agent = await loginAgent();
    evo.calls = [];
    for (const date of [SUNDAY, FRIDAY, '2026-11-19']) {
      const res = await sendTomorrow(agent, { scope: 'tomorrow', date });
      assert.equal(res.status, 409, date);
      assert.equal(res.body.code, 'DATE_CHANGED');
    }
    assert.equal(sends().length, 0);
    evo.calls = [];
    const res = await sendTomorrow(agent, { scope: 'tomorrow', date: 'mañana' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.sent, 1);
    assert.equal(res.body.date, SATURDAY);
  });

  it('«Enviar todos» ignores the date (no DATE_CHANGED after midnight)', async () => {
    evo.state = 'close';
    await book(booking({ date: WEDNESDAY, timeSlot: '14:00' }));
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T04:01:00.000Z');
    const agent = await loginAgent();
    const res = await sendTomorrow(agent, { scope: 'all', date: SATURDAY });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.sent, 1);
  });
});

describe('«Enviar los de mañana»: old clients and revivable messages', () => {
  it('an old client without a body (or with an unknown scope) gets «mañana», never next week\'s confirmations', async () => {
    evo.state = 'close';
    await book(booking({ date: WEDNESDAY, timeSlot: '14:00', clientPhone: '04247654321', clientName: 'Bea Luna' }));
    evo.state = 'open';
    await book(booking()); // SAT 10:30, confirmation sent
    await backdate();
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    evo.calls = [];
    const noBody = await sendTomorrow(agent);
    assert.equal(noBody.status, 200, JSON.stringify(noBody.body));
    assert.equal(noBody.body.scope, 'tomorrow');
    assert.equal(noBody.body.sent, 1);
    for (const body of [{}, { scope: 'everything' }, { scope: 'ALL' }]) {
      const res = await sendTomorrow(agent, body);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.scope, 'tomorrow');
    }
    const text = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).set('Content-Type', 'text/plain').send('scope=all');
    assert.equal(text.body.scope, 'tomorrow', JSON.stringify(text.body));
    assert.deepEqual(numbers(), ['584141234567']);
    assert.equal((await pending(agent)).count, 1, 'Bea\'s confirmation still waits');
  });

  it('a revivable confirmation older than 14 days is neither counted nor sent; her reminder still comes the day itself', async () => {
    evo.state = 'close';
    await book(booking());
    evo.state = 'open';
    await backdate();
    await expire({}, { createdDaysAgo: 15 });
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    const summary = await pending(agent);
    evo.calls = [];
    const res = await sendTomorrow(agent);
    assert.equal(res.body.sent, summary.tomorrow.count);
    assert.equal(summary.tomorrow.count, 0);
    await at('2026-11-21T13:03:00.000Z'); // Saturday 09:03
    await cron();
    assert.equal(reminderSends().length, 1);
  });

  it('revivable reminder for tomorrow (stored before a long outage) is counted once and revived, not duplicated', async () => {
    await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: 60 });
    await book(booking());
    await backdate();
    evo.state = 'close';
    await at('2026-11-20T23:03:00.000Z'); // 19:03 queued, down
    assert.equal((await cron()).body.remindersQueued, 1);
    await expire({ kind: 'reminder' });
    evo.state = 'open';
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    const summary = await pending(agent);
    assert.equal(summary.tomorrow.count, 1);
    evo.calls = [];
    const res = await sendTomorrow(agent);
    assert.equal(res.body.sent, 1);
    assert.equal(reminderSends().length, 1);
    assert.equal((await notifications({ kind: 'reminder' })).length, 1);
  });

  it('two presses in a row while sending (the panel calls again while remaining > 0) never send one twice', async () => {
    evo.state = 'close';
    const phones = ['04121110010', '04121110011', '04121110012', '04121110013', '04121110014', '04121110015'];
    const slots = ['08:30', '09:30', '10:30', '14:00', '15:00', '16:00'];
    for (let i = 0; i < phones.length; i += 1) {
      const r = await book(booking({ timeSlot: slots[i], clientPhone: phones[i], clientName: `Cli ${String.fromCharCode(65 + i)}` }));
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }
    evo.state = 'open';
    await backdate();
    await at('2026-11-21T00:20:00.000Z');
    const agent = await loginAgent();
    const summary = await pending(agent);
    assert.equal(summary.tomorrow.count, 6);
    evo.calls = [];
    const [a, b] = await Promise.all([sendTomorrow(agent, { date: SATURDAY }), sendTomorrow(agent, { date: SATURDAY })]);
    assert.equal(a.body.sent + b.body.sent, 6, JSON.stringify([a.body, b.body]));
    assert.equal(sends().length, 6);
    assert.equal(new Set(sends().map((c) => c.body.number)).size, 6);
    assert.equal(reminderSends().length, 0);
  });
});
