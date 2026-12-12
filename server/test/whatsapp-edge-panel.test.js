// Area B: «Últimos mensajes» ordering, hidden messages of cancelled appointments, and that
// stats.pending, the pending list and GET /pending agree.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { CSRF, NOW_ISO, SATURDAY, resetData, startTestApp, stopTestApp } from './helpers.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
let app;

const evo = { calls: [], state: 'open', sendStatus: 201, sendError: null };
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
    if (evo.sendError) throw new TypeError('fetch failed', { cause: Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    if (evo.sendStatus !== 201) return json(evo.sendStatus, { response: { message: ['Connection Closed'] } });
    return json(201, { key: { id: `MSG${evo.calls.length}` }, status: 'PENDING' });
  }
  if (path.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: 'nails-art', state: evo.state } });
  if (path.startsWith('/instance/fetchInstances')) return json(200, [{ name: 'nails-art', ownerJid: '584140000000@s.whatsapp.net', profileName: 'Nails Art' }]);
  return json(404, { response: { message: ['not found'] } });
}
const sends = () => evo.calls.filter((c) => c.path.startsWith('/message/send'));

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
  Object.assign(evo, { calls: [], state: 'open', sendStatus: 201, sendError: null });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = `${EVO}/`;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  await at(NOW_ISO);
  const { getSettingsDoc } = await import('../services/settings.service.js');
  const { Settings } = await import('../models/index.js');
  await getSettingsDoc();
  await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.ticketImage': false } });
});

async function at(iso) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
}
async function backdate(iso = NOW_ISO) {
  const { Appointment, Notification } = await import('../models/index.js');
  await Appointment.collection.updateMany({}, { $set: { createdAt: new Date(iso) } });
  await Notification.collection.updateMany({ createdAt: { $gt: new Date(iso) } }, { $set: { createdAt: new Date(iso) } });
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
let phoneSeq = 0;
async function adminBook(agent, { date = SATURDAY, timeSlot = '10:30', clientName } = {}) {
  phoneSeq += 1;
  const res = await agent.post('/api/admin/appointments').set(CSRF).send({
    serviceKey: 'manicura', date, timeSlot, clientName: clientName || `Clienta ${'abcdefghijklmnopqrstuvwxyz'[phoneSeq % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(phoneSeq / 26) % 26]}`, clientPhone: `0412${String(1000000 + phoneSeq).slice(-7)}`,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.appointment;
}
/** Inserts outbox rows directly (createdAt under our control). */
let keySeq = 0;
async function insertRows(rows) {
  const { Notification } = await import('../models/index.js');
  const docs = rows.map((r) => {
    keySeq += 1;
    return {
      key: r.key || `zz:${keySeq}`,
      kind: r.kind || 'test',
      clientName: r.clientName || `Fila ${keySeq}`,
      phone: r.phone || '584141110000',
      text: r.text || 'hola',
      status: r.status || 'sent',
      attempts: r.attempts ?? 1,
      lastError: '',
      uncertain: Boolean(r.uncertain),
      bySalon: true,
      withImage: false,
      expiresAt: r.expiresAt || new Date('2026-11-30T00:00:00.000Z'),
      createdAt: r.createdAt || new Date(NOW_ISO),
      updatedAt: r.createdAt || new Date(NOW_ISO),
      ...(r.sentAt ? { sentAt: r.sentAt } : {}),
      ...(r.appointmentId ? { appointmentId: r.appointmentId, appointmentDate: r.appointmentDate, appointmentTime: r.appointmentTime } : {}),
    };
  });
  const res = await Notification.collection.insertMany(docs);
  return Object.values(res.insertedIds).map(String);
}
const minutesAgo = (m) => new Date(new Date(NOW_ISO).getTime() - m * 60_000);
const activity = (m) => new Date(m.sentAt || m.createdAt).getTime();
async function consistency(agent) {
  const overview = (await agent.get('/api/admin/whatsapp')).body;
  const summary = (await agent.get('/api/admin/whatsapp/pending')).body;
  assert.equal(summary.count, overview.stats.pending, 'GET /pending count == stats.pending');
  assert.equal(overview.pending.length, Math.min(50, overview.stats.pending), 'pending list length == stats.pending (cap 50)');
  assert.ok(overview.pending.every((m) => m.sendable), 'every pending row is sendable');
  assert.deepEqual(summary.tomorrow, overview.tomorrow);
  return { overview, summary };
}

describe('«Últimos mensajes»: ordering', () => {
  it('with 45 messages shows exactly 30, newest activity (sentAt || createdAt) first', async () => {
    const agent = await loginAgent();
    const rows = [];
    for (let i = 0; i < 45; i += 1) {
      // Interleave: even rows sent (queued long ago, sent i minutes ago), odd rows still pending.
      if (i % 2 === 0) rows.push({ sentAt: minutesAgo(i * 3), createdAt: minutesAgo(5000 + i) });
      else rows.push({ status: 'failed', createdAt: minutesAgo(i * 3), clientName: `Pend ${i}` });
    }
    // Shuffle insert order so _id order means nothing.
    rows.reverse();
    await insertRows(rows);
    const { recent } = (await agent.get('/api/admin/whatsapp')).body;
    assert.equal(recent.length, 30);
    for (let i = 1; i < recent.length; i += 1) {
      assert.ok(activity(recent[i - 1]) >= activity(recent[i]), `row ${i} out of order`);
    }
    // The newest 30 activities are i = 0..29 (minutes 0..87).
    assert.equal(Math.max(...recent.map((m) => (new Date(NOW_ISO).getTime() - activity(m)) / 60_000)), 29 * 3);
  });

  it('a message queued days ago and sent just now goes on top of one queued and sent an hour ago', async () => {
    const agent = await loginAgent();
    const [oldQueued, fresh] = await insertRows([
      { sentAt: minutesAgo(1), createdAt: minutesAgo(3 * 24 * 60) },
      { sentAt: minutesAgo(60), createdAt: minutesAgo(61) },
    ]);
    await insertRows(Array.from({ length: 35 }, (_, i) => ({ sentAt: minutesAgo(120 + i), createdAt: minutesAgo(120 + i) })));
    const { recent } = (await agent.get('/api/admin/whatsapp')).body;
    assert.equal(recent[0].id, oldQueued);
    assert.equal(recent[1].id, fresh);
  });

  it('a message sent by «Enviar todos» jumps to the top of «Últimos mensajes»', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const appt = await adminBook(agent, { date: '2026-11-25', timeSlot: '14:00', clientName: 'Espera Mucho' });
    evo.sendError = null;
    await backdate('2026-11-14T14:00:00.000Z');
    await insertRows(Array.from({ length: 40 }, (_, i) => ({ sentAt: minutesAgo(10 + i), createdAt: minutesAgo(10 + i) })));
    let { recent } = (await agent.get('/api/admin/whatsapp')).body;
    assert.ok(!recent.some((m) => m.clientName === 'Espera Mucho'), 'queued two days ago: below the 30 newest');
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.sent, 1);
    ({ recent } = (await agent.get('/api/admin/whatsapp')).body);
    assert.equal(recent[0].clientName, 'Espera Mucho');
    assert.equal(recent[0].status, 'sent');
    assert.equal(recent[0].appointment.date, appt.date);
  });

  it('ties on the same instant are stable (same order on every load)', async () => {
    const agent = await loginAgent();
    const same = minutesAgo(5);
    await insertRows(Array.from({ length: 10 }, () => ({ sentAt: same, createdAt: same })));
    const a = (await agent.get('/api/admin/whatsapp')).body.recent.map((m) => m.id);
    const b = (await agent.get('/api/admin/whatsapp')).body.recent.map((m) => m.id);
    assert.deepEqual(a, b);
    assert.deepEqual(a, [...a].sort().reverse(), 'ties broken by _id desc');
  });

  it('failed, uncertain, skipped and test rows all show and are ordered together', async () => {
    const agent = await loginAgent();
    const [t, f, u, s] = await insertRows([
      { kind: 'test', sentAt: minutesAgo(4), createdAt: minutesAgo(4) },
      { status: 'failed', createdAt: minutesAgo(3) },
      { status: 'failed', uncertain: true, createdAt: minutesAgo(2) },
      { status: 'skipped', createdAt: minutesAgo(1) },
    ]);
    const { recent, stats } = (await agent.get('/api/admin/whatsapp')).body;
    assert.deepEqual(recent.map((m) => m.id), [s, u, f, t]);
    assert.equal(recent[1].uncertain, true);
    assert.equal(stats.pending, 0, 'test kind is never pending, uncertain never pending');
  });
});

describe('«Últimos mensajes»: cancelled appointments', () => {
  it('hides the never-sent confirmation, keeps the «cancelada» notice, and drops it from every pending count', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const appt = await adminBook(agent, { clientName: 'Cancela Uno' });
    const cancel = await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    const { Notification } = await import('../models/index.js');
    const rows = await Notification.find({ appointmentId: appt.id }).lean();
    assert.deepEqual(rows.map((r) => r.kind).sort(), ['cancelled', 'confirmation']);
    evo.sendError = null;
    const { overview, summary } = await consistency(agent);
    assert.ok(!overview.recent.some((m) => m.kind === 'confirmation' && m.clientName === 'Cancela Uno'));
    assert.ok(overview.recent.some((m) => m.kind === 'cancelled' && m.clientName === 'Cancela Uno'));
    // Only the cancelled notice is still worth sending.
    assert.equal(overview.stats.pending, 1);
    assert.equal(overview.pending[0].kind, 'cancelled');
    assert.equal(summary.tomorrow.count, 0, 'Monday: tomorrow is Tuesday, nothing');
  });

  it('keeps sent and uncertain messages of a cancelled appointment, hides failed and skipped ones', async () => {
    const agent = await loginAgent();
    const appt = await adminBook(agent, { clientName: 'Cancela Dos' });
    const cancel = await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    assert.equal(cancel.status, 200);
    const base = { appointmentId: new (await import('mongoose')).default.Types.ObjectId(appt.id), appointmentDate: SATURDAY, appointmentTime: '10:30', clientName: 'Cancela Dos' };
    const [sentR, uncertainR, failedR, skippedR, pendingR] = await insertRows([
      { ...base, kind: 'reminder', status: 'sent', sentAt: minutesAgo(1) },
      { ...base, kind: 'reminder', status: 'failed', uncertain: true },
      { ...base, kind: 'reminder', status: 'failed' },
      { ...base, kind: 'rescheduled', status: 'skipped' },
      { ...base, kind: 'reminder', status: 'pending' },
    ]);
    const { overview } = await consistency(agent);
    const ids = overview.recent.map((m) => m.id);
    assert.ok(ids.includes(sentR), 'sent stays');
    assert.ok(ids.includes(uncertainR), 'uncertain stays (it may have arrived)');
    assert.ok(!ids.includes(failedR), 'failed hidden');
    assert.ok(!ids.includes(skippedR), 'skipped hidden');
    assert.ok(!ids.includes(pendingR), 'pending hidden');
    assert.ok(!overview.pending.some((m) => [failedR, pendingR].includes(m.id)), 'reminders for a cancelled appointment are never pending');
  });

  it('pending reminder of a cancelled appointment for tomorrow: not counted and never sent by «Enviar los de mañana»', async () => {
    const agent = await loginAgent();
    const appt = await adminBook(agent, { clientName: 'Cancela Mañana' });
    await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    const mongoose = (await import('mongoose')).default;
    await insertRows([{ kind: 'reminder', status: 'pending', appointmentId: new mongoose.Types.ObjectId(appt.id), appointmentDate: SATURDAY, appointmentTime: '10:30', expiresAt: new Date('2026-11-21T14:00:00.000Z') }]);
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const { overview, summary } = await consistency(agent);
    assert.equal(summary.tomorrow.count, 0);
    assert.equal(overview.stats.pending, 0);
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ date: SATURDAY });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.sent, 0);
    assert.equal(sends().length, 0);
    evo.calls = [];
    await cron();
    assert.equal(sends().length, 0);
  });

  it('31 newer hidden rows never push older visible rows out: the panel still shows 30', async () => {
    const agent = await loginAgent();
    const appt = await adminBook(agent, { clientName: 'Cancela Muchas' });
    await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    const mongoose = (await import('mongoose')).default;
    const id = new mongoose.Types.ObjectId(appt.id);
    // 31 never-sent messages for the cancelled appointment, newer than everything else.
    await insertRows(Array.from({ length: 31 }, (_, i) => ({ kind: 'reminder', status: 'skipped', appointmentId: id, appointmentDate: SATURDAY, appointmentTime: '10:30', createdAt: new Date(new Date(NOW_ISO).getTime() + (i + 1) * 1000) })));
    // 40 older, visible test messages.
    await insertRows(Array.from({ length: 40 }, (_, i) => ({ sentAt: minutesAgo(30 + i), createdAt: minutesAgo(30 + i) })));
    const { recent } = (await agent.get('/api/admin/whatsapp')).body;
    assert.ok(recent.every((m) => !(m.kind === 'reminder' && m.appointment?.status === 'cancelled')));
    assert.equal(recent.length, 30, `expected 30 visible, got ${recent.length}`);
  });

  it('with more than 60 newer hidden rows the panel is not left empty', async () => {
    const agent = await loginAgent();
    const appts = [];
    for (const slot of ['09:00', '10:30', '14:00', '15:30', '17:00']) appts.push(await adminBook(agent, { timeSlot: slot }));
    for (const a of appts) await agent.patch(`/api/admin/appointments/${a.id}/cancel`).set(CSRF);
    // The real cancellations above made 10 rows (confirmation sent + cancelled sent): push them back.
    const { Notification } = await import('../models/index.js');
    await Notification.collection.updateMany({}, { $set: { createdAt: minutesAgo(600), sentAt: minutesAgo(600) } });
    const mongoose = (await import('mongoose')).default;
    const hidden = [];
    appts.forEach((a, k) => {
      for (let i = 0; i < 13; i += 1) {
        hidden.push({ kind: 'reminder', status: 'failed', appointmentId: new mongoose.Types.ObjectId(a.id), appointmentDate: SATURDAY, appointmentTime: a.timeSlot, createdAt: minutesAgo(k * 13 + i) });
      }
    });
    await insertRows(hidden); // 65 hidden rows in the last hour
    const { recent } = (await agent.get('/api/admin/whatsapp')).body;
    assert.equal(recent.length, 10, `the 10 sent messages should show, got ${recent.length}`);
  });
});

describe('moved appointments', () => {
  it('confirmation queued for the old time is not pending after a move; recent marks it moved; counts agree', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const appt = await adminBook(agent, { date: '2026-11-25', timeSlot: '10:30', clientName: 'Mueve Una' });
    const moved = await agent.patch(`/api/admin/appointments/${appt.id}/reschedule`).set(CSRF).send({ date: '2026-11-25', timeSlot: '15:30' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    evo.sendError = null;
    const { overview } = await consistency(agent);
    const conf = overview.recent.find((m) => m.kind === 'confirmation' && m.clientName === 'Mueve Una');
    assert.ok(conf, 'old confirmation still visible (appointment is not cancelled)');
    assert.equal(conf.appointment.moved, true);
    assert.equal(conf.sendable, false);
    assert.equal(overview.stats.pending, 1, 'only the rescheduled notice');
    assert.equal(overview.pending[0].kind, 'rescheduled');
    assert.equal(overview.pending[0].appointment.moved, false);
  });

  it('two moves: the first notice is no longer pending, only the latest', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const appt = await adminBook(agent, { date: '2026-11-25', timeSlot: '10:30', clientName: 'Mueve Dos' });
    await agent.patch(`/api/admin/appointments/${appt.id}/reschedule`).set(CSRF).send({ date: '2026-11-25', timeSlot: '14:00' });
    await agent.patch(`/api/admin/appointments/${appt.id}/reschedule`).set(CSRF).send({ date: '2026-11-25', timeSlot: '17:00' });
    evo.sendError = null;
    const { Notification } = await import('../models/index.js');
    assert.equal(await Notification.countDocuments({ kind: 'rescheduled' }), 2);
    const { overview } = await consistency(agent);
    assert.equal(overview.stats.pending, 1);
    assert.equal(overview.pending[0].appointment.timeSlot, '17:00');
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ scope: 'all' });
    assert.equal(sent.body.sent, 1);
    assert.equal(sends().length, 1);
    assert.equal((await consistency(agent)).overview.stats.pending, 0);
  });

  it('moved then cancelled: confirmation and reschedule notice both hidden, cancelled notice shown', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const appt = await adminBook(agent, { date: '2026-11-25', timeSlot: '10:30', clientName: 'Mueve Cancela' });
    await agent.patch(`/api/admin/appointments/${appt.id}/reschedule`).set(CSRF).send({ date: '2026-11-25', timeSlot: '14:00' });
    await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    evo.sendError = null;
    const { overview } = await consistency(agent);
    const mine = overview.recent.filter((m) => m.clientName === 'Mueve Cancela');
    assert.deepEqual(mine.map((m) => m.kind), ['cancelled']);
    assert.equal(overview.stats.pending, 1);
  });
});

describe('pending counts agree', () => {
  it('mix of live, revivable, other dates, uncertain, out-of-attempts, test and switched-off kinds', async () => {
    const agent = await loginAgent();
    evo.sendError = 'refused';
    const a = await adminBook(agent, { date: SATURDAY, timeSlot: '09:00' });
    const b = await adminBook(agent, { date: '2026-11-25', timeSlot: '09:00' });
    const c = await adminBook(agent, { date: '2026-11-26', timeSlot: '09:00' });
    const d = await adminBook(agent, { date: '2026-11-27', timeSlot: '09:00' });
    evo.sendError = null;
    const { Notification } = await import('../models/index.js');
    // b: expired under the old rule but revivable; c: uncertain; d: out of attempts.
    await Notification.updateOne({ appointmentId: b.id }, { $set: { expiresAt: minutesAgo(30) } });
    await Notification.updateOne({ appointmentId: c.id }, { $set: { uncertain: true } });
    await Notification.updateOne({ appointmentId: d.id }, { $set: { attempts: 99 } });
    await insertRows([{ kind: 'test', status: 'pending' }, { kind: 'agenda', status: 'pending' }]);
    let { overview, summary } = await consistency(agent);
    assert.equal(overview.stats.pending, 2, 'a (live) + b (revivable)');
    assert.deepEqual(new Set(overview.pending.map((m) => m.appointment.date)), new Set([SATURDAY, '2026-11-25']));
    assert.equal(summary.tomorrow.count, 0, 'Monday: tomorrow is Tuesday');
    const off = await agent.put('/api/settings').set(CSRF).send({ notifications: { confirmations: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    ({ overview } = await consistency(agent));
    assert.equal(overview.stats.pending, 0);
    void a;
  });

  it('more than 50 pending: stats.pending and /pending agree, list capped at 50 soonest first', async () => {
    const agent = await loginAgent();
    const appt = await adminBook(agent, { date: '2026-11-25', timeSlot: '09:00' });
    const { Notification } = await import('../models/index.js');
    const mongoose = (await import('mongoose')).default;
    // A cancelled notice cannot be faked without cancelling; use the real appointment's confirmation
    // rows by making 55 distinct appointments would be slow, so use cancelled notices on a cancelled one.
    await agent.patch(`/api/admin/appointments/${appt.id}/cancel`).set(CSRF);
    await Notification.deleteMany({});
    const id = new mongoose.Types.ObjectId(appt.id);
    await insertRows(Array.from({ length: 55 }, (_, i) => ({ kind: 'cancelled', status: 'pending', attempts: 0, appointmentId: id, appointmentDate: '2026-11-25', appointmentTime: '09:00', createdAt: minutesAgo(i) })));
    const { overview } = await consistency(agent);
    assert.equal(overview.stats.pending, 55);
    assert.equal(overview.pending.length, 50);
  });

  it('message whose appointment was deleted: never pending, still visible', async () => {
    const agent = await loginAgent();
    const mongoose = (await import('mongoose')).default;
    const [ghost] = await insertRows([{ kind: 'confirmation', status: 'pending', attempts: 0, appointmentId: new mongoose.Types.ObjectId(), appointmentDate: SATURDAY, appointmentTime: '10:30' }]);
    const { overview } = await consistency(agent);
    assert.equal(overview.stats.pending, 0);
    const row = overview.recent.find((m) => m.id === ghost);
    assert.ok(row, 'still in the log');
    assert.equal(row.sendable, false);
  });

  it('tomorrow.count equals what «Enviar los de mañana» sends, with cancelled and moved ones around', async () => {
    const { Settings } = await import('../models/index.js');
    await Settings.updateOne({ key: 'main' }, { $set: { 'notifications.reminderMode': 'before', 'notifications.reminderMinutes': 60 } });
    const agent = await loginAgent();
    const keep = await adminBook(agent, { timeSlot: '09:00', clientName: 'Se Queda' }); // confirmation sent
    evo.sendError = 'refused';
    const wait = await adminBook(agent, { timeSlot: '10:30', clientName: 'Espera Conf' }); // confirmation waits
    const gone = await adminBook(agent, { timeSlot: '14:00', clientName: 'Se Va' });
    await agent.patch(`/api/admin/appointments/${gone.id}/cancel`).set(CSRF); // cancelled notice waits
    const away = await adminBook(agent, { timeSlot: '15:30', clientName: 'Se Muda' });
    await agent.patch(`/api/admin/appointments/${away.id}/reschedule`).set(CSRF).send({ date: '2026-11-25', timeSlot: '15:30' });
    evo.sendError = null;
    await backdate();
    await at('2026-11-21T00:20:00.000Z'); // Friday 20:20
    const { overview, summary } = await consistency(agent);
    // keep: reminder queued; wait: confirmation; gone: cancelled notice (for Saturday). away moved to the 25th.
    evo.calls = [];
    const sent = await agent.post('/api/admin/whatsapp/send-pending').set(CSRF).send({ date: SATURDAY });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.sent, summary.tomorrow.count, `tomorrow.count ${summary.tomorrow.count} vs sent ${sent.body.sent}`);
    // skipped: the stale confirmations of «Se Va» (cancelled) and «Se Muda» (moved) are settled, never sent.
    assert.equal(sends().length, summary.tomorrow.count);
    const names = sends().map((c) => c.body.number);
    assert.equal(new Set(names).size, names.length, 'one message per client');
    assert.ok(summary.tomorrow.otherDates.includes('2026-11-25'));
    // Afterwards the cron never repeats a reminder for «Se Queda».
    evo.calls = [];
    await at('2026-11-21T12:03:00.000Z'); // Saturday 08:03, 57 min before 09:00
    await cron();
    const texts = sends().map((c) => c.body.text ?? c.body.caption);
    assert.equal(texts.filter((t) => /recordamos|Tu cita es en/.test(t)).length, 0, `no duplicate reminder from the cron: ${JSON.stringify(texts)}`);
    void overview; void keep; void wait;
  });
});

const cron = () => request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`);
