// Timing of the WhatsApp reminder (shared/whatsapp-messages.js reminderLead / sameDayLead /
// reminderWhen + notification.service reminderLeadFor) driven through the real cron job over
// simulated days: every 10 minutes /api/cron/whatsapp runs, bookings, moves and cancellations
// happen at their own instants, and each send is logged with its Caracas time.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';

import { CSRF, NOW_ISO, SATURDAY, booking, resetData, startTestApp, stopTestApp } from './helpers.js';
import { reminderLead, reminderWhen, sameDayLead } from '../../shared/whatsapp-messages.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
const EVO = 'https://evo.test';
const FRIDAY = '2026-11-20';
const SUNDAY = '2026-11-22';
let app;

// ---------- fake Evolution API (only what the job and the notices use) ----------
const evo = { calls: [], state: 'open' };
const realFetch = globalThis.fetch;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function fakeFetch(url, init = {}) {
  const u = String(url);
  if (!u.startsWith(EVO)) return realFetch(url, init);
  const path = u.slice(EVO.length);
  const body = init.body ? JSON.parse(init.body) : null;
  evo.calls.push({ method: init.method, path, body });
  if (path.startsWith('/message/sendText/') || path.startsWith('/message/sendMedia/')) {
    if (evo.state !== 'open') return json(500, { response: { message: ['Connection Closed'] } });
    return json(201, { key: { id: `MSG${evo.calls.length}` }, status: 'PENDING' });
  }
  if (path.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: 'nails-art', state: evo.state } });
  return json(404, { response: { message: ['not found'] } });
}

const isSend = (c) => c.path.startsWith('/message/sendText/') || c.path.startsWith('/message/sendMedia/');
const sends = () => evo.calls.filter(isSend);
const textOf = (call) => call.body.text ?? call.body.caption;
const isReminder = (text) => /Te recordamos tu cita|Tu cita es en/.test(text);
const cron = () => request(app).get('/api/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`);

/** ISO instant of a Caracas wall time (UTC-4, no DST). */
const cc = (date, hm) => new Date(`${date}T${hm}:00-04:00`).toISOString();
/** «2026-11-20 19:00» in Caracas. */
const label = (ms) => new Date(ms - 4 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const wa = (phone) => `58${phone.slice(1)}`;

async function at(iso) {
  const { setFixedInstant } = await import('../lib/clock.js');
  setFixedInstant(iso);
}

async function setPrefs(p) {
  const { getSettingsDoc } = await import('../services/settings.service.js');
  const { Settings } = await import('../models/index.js');
  await getSettingsDoc();
  const $set = {};
  for (const [k, v] of Object.entries(p)) $set[`notifications.${k}`] = v;
  await Settings.updateOne({ key: 'main' }, { $set });
}

/** Mongoose stamps createdAt / rescheduledAt with the real clock: pin them to the simulated instant. */
async function pin(id, field, iso) {
  const { Appointment } = await import('../models/index.js');
  await Appointment.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { $set: { [field]: new Date(iso) } });
}

let agent;
async function loginAgent() {
  const a = request.agent(app);
  const { AdminUser } = await import('../models/index.js');
  if (!(await AdminUser.exists({ username: 'tiago' }))) {
    const { hashPassword } = await import('../lib/password.js');
    await AdminUser.create({ username: 'tiago', passwordHash: await hashPassword('una-clave-muy-larga'), role: 'superadmin' });
  }
  const res = await a.post('/api/auth/login').set(CSRF).send({ username: 'tiago', password: 'una-clave-muy-larga' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return a;
}

/**
 * Runs the cron every `step` minutes from `from` to `to` (both included) and the `events` at their
 * own instants (an event at the same instant as a run goes first). Returns every send with its time.
 */
async function simulate(from, to, events = [], step = 10) {
  const timeline = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += step * 60_000) timeline.push({ t, cron: true });
  for (const e of events) timeline.push({ t: Date.parse(e.at), run: e.run, name: e.name });
  timeline.sort((a, b) => a.t - b.t || (a.cron ? 1 : 0) - (b.cron ? 1 : 0));
  const log = [];
  for (const item of timeline) {
    await at(new Date(item.t).toISOString());
    const before = evo.calls.length;
    if (item.cron) {
      const r = await cron();
      assert.equal(r.status, 200, JSON.stringify(r.body));
    } else {
      await item.run();
    }
    for (const c of evo.calls.slice(before).filter(isSend)) {
      log.push({ at: label(item.t), number: c.body.number, text: textOf(c), byCron: Boolean(item.cron) });
    }
  }
  return log;
}

const remindersFor = (log, phone) => log.filter((s) => s.number === wa(phone) && isReminder(s.text));

/** Admin booking as a timeline event; stores the result (id, confirmation text) in `into[key]`. */
function adminBookAt(into, key, iso, { date, timeSlot, phone, name = 'Clienta Prueba' }) {
  return {
    at: iso,
    name: key,
    run: async () => {
      const before = evo.calls.length;
      const res = await agent.post('/api/admin/appointments').set(CSRF).send({ serviceKey: 'manicura', date, timeSlot, clientName: name, clientPhone: phone });
      assert.equal(res.status, 201, `${key}: ${JSON.stringify(res.body)}`);
      await pin(res.body.appointment.id, 'createdAt', iso);
      const sent = evo.calls.slice(before).filter(isSend);
      into[key] = { id: res.body.appointment.id, phone, whatsapp: res.body.whatsapp, confirmation: sent[0] ? textOf(sent[0]) : null };
    },
  };
}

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
  Object.assign(evo, { calls: [], state: 'open' });
  process.env.CRON_SECRET = SECRET;
  process.env.EVOLUTION_API_URL = `${EVO}/`;
  process.env.EVOLUTION_API_KEY = 'evo-key';
  await at(NOW_ISO);
  // Text-only notices (the ticket image is slow to draw and irrelevant to timing).
  await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: 120, ticketImage: false });
  agent = await loginAgent();
});

// ---------- pure rule ----------

describe('timing: pure reminderLead / sameDayLead / reminderWhen', () => {
  const evening = (reminderTime, reminderMinutes) => ({ reminders: true, reminderMode: 'eveningBefore', reminderTime, reminderMinutes });

  it('evening lead for every reminder hour and appointment hour 07:00..20:00', () => {
    for (const rt of ['16:00', '19:00', '21:00']) {
      for (let h = 7; h <= 20; h++) {
        const slot = `${String(h).padStart(2, '0')}:00`;
        const expected = 1440 - Number(rt.slice(0, 2)) * 60 + h * 60;
        // Booked days before: the evening lead.
        assert.equal(reminderLead({ minutesLeft: 3 * 1440, timeSlot: slot, prefs: evening(rt, 90) }), expected, `${rt} ${slot}`);
        assert.equal(reminderWhen(evening(rt, 90), expected), 'la noche anterior', `${rt} ${slot}`);
      }
    }
  });

  it('sameDayLead caps at 180 and falls back to 60 for nonsense', () => {
    assert.deepEqual([30, 90, 180, 360, 1440].map((m) => sameDayLead({ reminderMinutes: m })), [30, 90, 180, 180, 180]);
    assert.equal(sameDayLead({ reminderMinutes: 0 }), 60);
    assert.equal(sameDayLead({ reminderMinutes: 'x' }), 60);
    assert.equal(sameDayLead({}), 60);
  });

  it('booked after the evening without confirmation: same-day lead, never before 07:00, 30-min notice margin', () => {
    const p = evening('19:00', 90);
    // Booked Fri 20:00 (minutesSinceBooked 0), appointment Sat 10:00: 840 left.
    assert.equal(reminderLead({ minutesLeft: 840, timeSlot: '10:00', prefs: p }), 90);
    assert.equal(reminderLead({ minutesLeft: 840, timeSlot: '10:00', prefs: p, toldAtBooking: true }), null);
    // 08:00 - 90 = 06:30 < 07:00: none.
    assert.equal(reminderLead({ minutesLeft: 720, timeSlot: '08:00', prefs: p }), null);
    // 08:30 - 90 = 07:00 exactly: allowed.
    assert.equal(reminderLead({ minutesLeft: 750, timeSlot: '08:30', prefs: p }), 90);
    // Same morning: notice 119 < 90 + 30.
    assert.equal(reminderLead({ minutesLeft: 119, timeSlot: '12:00', prefs: p, toldAtBooking: true }), null);
    assert.equal(reminderLead({ minutesLeft: 120, timeSlot: '12:00', prefs: p, toldAtBooking: true }), 90);
    assert.equal(reminderWhen(p, 90), '1 hora y 30 minutos antes');
    assert.equal(reminderWhen(evening('19:00', 360), 180), '3 horas antes');
  });

  it("mode 'before' uses reminderMinutes only (no 07:00 floor, no cap)", () => {
    const p = { reminders: true, reminderMode: 'before', reminderTime: '19:00', reminderMinutes: 360 };
    assert.equal(reminderLead({ minutesLeft: 2000, timeSlot: '07:00', prefs: p }), 360); // 01:00 is fine here
    assert.equal(reminderLead({ minutesLeft: 389, timeSlot: '07:00', prefs: p }), null);
    assert.equal(reminderLead({ minutesLeft: 390, timeSlot: '07:00', prefs: p }), 360);
    const day = { ...p, reminderMinutes: 1440 };
    assert.equal(reminderLead({ minutesLeft: 1469, timeSlot: '10:00', prefs: day }), null);
    assert.equal(reminderLead({ minutesLeft: 1470, timeSlot: '10:00', prefs: day }), 1440);
    assert.equal(reminderWhen(day, 1440), '24 horas antes');
    assert.equal(reminderLead({ minutesLeft: 5, timeSlot: '10:00', prefs: p }), null);
  });
});

// ---------- simulated days through the cron ----------

describe('timing: evening mode over a simulated Friday → Saturday', () => {
  it('19:00 / 2 h: every booking gets exactly what its confirmation promised, at the right time', async () => {
    const b = {};
    const events = [
      // Days ahead (Friday noon): the evening before at 19:00.
      adminBookAt(b, 'A', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '07:00', phone: '04121110001' }),
      adminBookAt(b, 'B', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '20:00', phone: '04121110002' }),
      // 18:20 for 10:00: 940 min notice ≥ 900 + 30 → evening.
      adminBookAt(b, 'C', cc(FRIDAY, '18:20'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110003' }),
      // 18:40 for 17:00: 1340 < 1320 + 30 → the confirmation is her evening; nothing on the day.
      adminBookAt(b, 'D', cc(FRIDAY, '18:40'), { date: SATURDAY, timeSlot: '17:00', phone: '04121110004' }),
      // After the hour: nothing on the day.
      adminBookAt(b, 'E', cc(FRIDAY, '19:30'), { date: SATURDAY, timeSlot: '16:00', phone: '04121110005' }),
      // Booked in the small hours of the same day.
      adminBookAt(b, 'F', cc(SATURDAY, '05:00'), { date: SATURDAY, timeSlot: '08:00', phone: '04121110006' }), // 06:00 < 07:00 → none
      adminBookAt(b, 'K', cc(SATURDAY, '05:00'), { date: SATURDAY, timeSlot: '09:00', phone: '04121110011' }), // 07:00 exactly
      // Same morning.
      adminBookAt(b, 'G', cc(SATURDAY, '07:00'), { date: SATURDAY, timeSlot: '11:00', phone: '04121110007' }), // 09:00
      adminBookAt(b, 'I', cc(SATURDAY, '09:30'), { date: SATURDAY, timeSlot: '12:00', phone: '04121110009' }), // 150 notice: 10:00
      adminBookAt(b, 'J', cc(SATURDAY, '12:05'), { date: SATURDAY, timeSlot: '14:30', phone: '04121110010' }), // 145 notice: none
      // 20 minutes before.
      adminBookAt(b, 'H', cc(SATURDAY, '12:40'), { date: SATURDAY, timeSlot: '13:00', phone: '04121110008' }),
    ];
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '21:00'), events);

    const expected = {
      A: '2026-11-20 19:00',
      B: '2026-11-20 19:00',
      C: '2026-11-20 19:00',
      D: null,
      E: null,
      F: null,
      K: '2026-11-21 07:00',
      G: '2026-11-21 09:00',
      I: '2026-11-21 10:00',
      J: null,
      H: null,
    };
    const promise = { A: 'la noche anterior', B: 'la noche anterior', C: 'la noche anterior', K: '2 horas antes', G: '2 horas antes', I: '2 horas antes' };
    const problems = [];
    for (const [key, when] of Object.entries(expected)) {
      const r = remindersFor(log, b[key].phone);
      const got = r.map((x) => x.at);
      if (JSON.stringify(got) !== JSON.stringify(when ? [when] : [])) problems.push(`${key}: reminders at ${JSON.stringify(got)}, expected ${when}`);
      const promised = /Te escribo (.+) para recordártela/.exec(b[key].confirmation || '')?.[1] || null;
      if (promised !== (promise[key] || null)) problems.push(`${key}: confirmation promised ${promised}, expected ${promise[key] || null}`);
      // A promise without a reminder (or the reverse) is the worst outcome.
      if (Boolean(promised) !== Boolean(r.length)) problems.push(`${key}: promise/reminder mismatch`);
    }
    assert.deepEqual(problems, []);
    // The evening reminders speak of tomorrow; the same-day ones count down.
    for (const s of log.filter((x) => isReminder(x.text))) {
      if (s.at.startsWith(FRIDAY)) assert.match(s.text, /Te recordamos tu cita de \*mañana\*/);
      else assert.match(s.text, /Tu cita es en \*2 horas\*/, s.at);
    }
  });

  it('16:00 reminder hour: a 07:00 and a 20:00 appointment both get theirs at 16:00 the day before, once', async () => {
    await setPrefs({ reminderTime: '16:00', reminderMinutes: 30 });
    const b = {};
    const events = [
      adminBookAt(b, 'early', cc(FRIDAY, '09:00'), { date: SUNDAY, timeSlot: '07:00', phone: '04121110021' }),
      adminBookAt(b, 'late', cc(FRIDAY, '09:00'), { date: SATURDAY, timeSlot: '20:00', phone: '04121110022' }),
      // 17:00 Friday, after the hour, confirmation sent: nothing on Saturday.
      adminBookAt(b, 'after', cc(FRIDAY, '17:00'), { date: SATURDAY, timeSlot: '12:00', phone: '04121110023' }),
      // Saturday 06:00 for 07:30: 30 before = 07:00 exactly, notice 90 ≥ 60.
      adminBookAt(b, 'dawn', cc(SATURDAY, '06:00'), { date: SATURDAY, timeSlot: '07:30', phone: '04121110024' }),
      // Saturday 07:30 for 08:30: notice 60 = 30 + 30, reminder at 08:00.
      adminBookAt(b, 'tight', cc(SATURDAY, '07:30'), { date: SATURDAY, timeSlot: '08:30', phone: '04121110025' }),
    ];
    const log = await simulate(cc(FRIDAY, '09:00'), cc(SUNDAY, '08:00'), events);
    assert.deepEqual(remindersFor(log, '04121110021').map((x) => x.at), ['2026-11-21 16:00']);
    assert.deepEqual(remindersFor(log, '04121110022').map((x) => x.at), ['2026-11-20 16:00']);
    assert.deepEqual(remindersFor(log, '04121110023').map((x) => x.at), []);
    assert.doesNotMatch(b.after.confirmation, /Te escribo/);
    assert.deepEqual(remindersFor(log, '04121110024').map((x) => x.at), ['2026-11-21 07:00']);
    assert.match(b.dawn.confirmation, /Te escribo 30 minutos antes/);
    // 08:30 booked 07:30: notice 60 ≥ 30 + 30 → 08:00.
    assert.deepEqual(remindersFor(log, '04121110025').map((x) => x.at), ['2026-11-21 08:00']);
    assert.match(b.tight.confirmation, /Te escribo 30 minutos antes/);
  });

  it('21:00 reminder hour: 07:00 gets 21:00 the day before; booked 20:40 for 10:00 gets nothing more', async () => {
    await setPrefs({ reminderTime: '21:00', reminderMinutes: 90 });
    const b = {};
    const events = [
      adminBookAt(b, 'early', cc(FRIDAY, '10:00'), { date: SATURDAY, timeSlot: '07:00', phone: '04121110031' }),
      // 20:40 for 10:00: notice 800 < 780 + 30 → the confirmation was the evening notice.
      adminBookAt(b, 'close', cc(FRIDAY, '20:40'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110032' }),
      // 20:20 for 12:00: notice 940 ≥ 900 + 30 → the 21:00 reminder.
      adminBookAt(b, 'fits', cc(FRIDAY, '20:20'), { date: SATURDAY, timeSlot: '12:00', phone: '04121110033' }),
    ];
    const log = await simulate(cc(FRIDAY, '10:00'), cc(SATURDAY, '13:00'), events);
    assert.deepEqual(remindersFor(log, '04121110031').map((x) => x.at), ['2026-11-20 21:00']);
    assert.deepEqual(remindersFor(log, '04121110032').map((x) => x.at), []);
    assert.doesNotMatch(b.close.confirmation, /Te escribo/);
    assert.deepEqual(remindersFor(log, '04121110033').map((x) => x.at), ['2026-11-20 21:00']);
    assert.match(b.fits.confirmation, /Te escribo la noche anterior/);
  });

  it('reminderMinutes 360 / 1440 in evening mode: the same-day reminder is capped at 3 hours', async () => {
    for (const minutes of [360, 1440]) {
      await resetData();
      evo.calls = [];
      await setPrefs({ reminderMode: 'eveningBefore', reminderTime: '19:00', reminderMinutes: minutes, ticketImage: false });
      agent = await loginAgent();
      const b = {};
      const log = await simulate(cc(SATURDAY, '07:00'), cc(SATURDAY, '16:00'), [
        adminBookAt(b, 'x', cc(SATURDAY, '07:00'), { date: SATURDAY, timeSlot: '15:00', phone: '04121110041' }),
      ]);
      assert.match(b.x.confirmation, /Te escribo 3 horas antes/, String(minutes));
      assert.deepEqual(remindersFor(log, '04121110041').map((x) => x.at), ['2026-11-21 12:00'], String(minutes));
    }
  });
});

describe("timing: mode 'before'", () => {
  it('1440: reminded 24 hours before; booked 23 h ahead gets none and is promised none', async () => {
    await setPrefs({ reminderMode: 'before', reminderMinutes: 1440 });
    const b = {};
    const log = await simulate(cc(FRIDAY, '09:00'), cc(SATURDAY, '13:00'), [
      adminBookAt(b, 'ok', cc(FRIDAY, '09:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110051' }), // 25 h
      adminBookAt(b, 'no', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '11:00', phone: '04121110052' }), // 23 h
    ]);
    assert.match(b.ok.confirmation, /Te escribo 24 horas antes/);
    assert.deepEqual(remindersFor(log, '04121110051').map((x) => x.at), ['2026-11-20 10:00']);
    assert.match(remindersFor(log, '04121110051')[0].text, /Te recordamos tu cita de \*mañana\*/);
    assert.doesNotMatch(b.no.confirmation, /Te escribo/);
    assert.deepEqual(remindersFor(log, '04121110052'), []);
  });

  it('360 for a 07:00 appointment: goes at 01:00 (no 07:00 floor in this mode)', async () => {
    await setPrefs({ reminderMode: 'before', reminderMinutes: 360 });
    const b = {};
    const log = await simulate(cc(FRIDAY, '18:00'), cc(SATURDAY, '07:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '18:00'), { date: SATURDAY, timeSlot: '07:00', phone: '04121110061' }),
    ]);
    assert.match(b.x.confirmation, /Te escribo 6 horas antes/);
    assert.deepEqual(remindersFor(log, '04121110061').map((x) => x.at), ['2026-11-21 01:00']);
  });

  it('30: booked 20 min before gets neither reminder nor promise', async () => {
    await setPrefs({ reminderMode: 'before', reminderMinutes: 30 });
    const b = {};
    const log = await simulate(cc(SATURDAY, '09:40'), cc(SATURDAY, '10:00'), [
      adminBookAt(b, 'x', cc(SATURDAY, '09:40'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110071' }),
    ], 5);
    assert.doesNotMatch(b.x.confirmation, /Te escribo/);
    assert.deepEqual(remindersFor(log, '04121110071'), []);
  });
});

describe('timing: confirmations switched off', () => {
  it('booked Friday 18:40 (inside the margin) with no confirmation: same-day reminder on Saturday', async () => {
    await setPrefs({ confirmations: false, reminderMinutes: 90 });
    const b = {};
    const log = await simulate(cc(FRIDAY, '18:40'), cc(SATURDAY, '17:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '18:40'), { date: SATURDAY, timeSlot: '17:00', phone: '04121110081' }),
    ]);
    assert.equal(b.x.confirmation, null, 'no confirmation');
    assert.deepEqual(remindersFor(log, '04121110081').map((x) => x.at), ['2026-11-21 15:30']);
  });

  it('booked Friday 20:00 with no confirmation, 07:30 and 08:00 appointments at 30 / 90 minutes', async () => {
    await setPrefs({ confirmations: false, reminderMinutes: 30 });
    const b = {};
    const log = await simulate(cc(FRIDAY, '20:00'), cc(SATURDAY, '09:00'), [
      adminBookAt(b, 'a', cc(FRIDAY, '20:00'), { date: SATURDAY, timeSlot: '07:30', phone: '04121110091' }), // 07:00
      adminBookAt(b, 'b', cc(FRIDAY, '20:00'), { date: SATURDAY, timeSlot: '06:00', phone: '04121110092' }), // 05:30: none
    ]);
    assert.deepEqual(remindersFor(log, '04121110091').map((x) => x.at), ['2026-11-21 07:00']);
    assert.deepEqual(remindersFor(log, '04121110092'), []);
  });

  it('booked days ahead with confirmations off: still the evening reminder', async () => {
    await setPrefs({ confirmations: false });
    const b = {};
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '11:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '11:00', phone: '04121110101' }),
    ]);
    assert.deepEqual(remindersFor(log, '04121110101').map((x) => x.at), ['2026-11-20 19:00']);
  });
});

describe('timing: reschedules and cancellations', () => {
  it('client moves at 20:00 Friday (after her 19:00 reminder) to Sat 15:00: nothing more on Saturday', async () => {
    const created = (await request(app).post('/api/appointments').set(CSRF).send(booking({ timeSlot: '10:30' }))).body.appointment;
    assert.ok(created, 'booked on Monday');
    await pin(created.id, 'createdAt', NOW_ISO);
    let moveText = null;
    const log = await simulate(cc(FRIDAY, '18:00'), cc(SATURDAY, '15:00'), [
      {
        at: cc(FRIDAY, '20:00'),
        run: async () => {
          const before = evo.calls.length;
          const res = await request(app).patch(`/api/appointments/${created.id}/reschedule`).set(CSRF).send({ phone: '04141234567', date: SATURDAY, timeSlot: '15:00' });
          assert.equal(res.status, 200, JSON.stringify(res.body));
          await pin(created.id, 'rescheduledAt', cc(FRIDAY, '20:00'));
          moveText = textOf(evo.calls.slice(before).filter(isSend)[0]);
        },
      },
    ]);
    const r = remindersFor(log, '04141234567');
    assert.deepEqual(r.map((x) => x.at), ['2026-11-20 19:00'], 'only the 19:00 one for 10:30');
    assert.match(r[0].text, /10:30 a\. m\./);
    assert.match(moveText, /reagendada/);
    assert.doesNotMatch(moveText, /Te recuerdo/, 'no reminder is promised for the new time');
  });

  it('admin moves at 18:00 Friday (before the hour) to Sat 15:00: one 19:00 reminder, for the new time', async () => {
    const b = {};
    let moveText = null;
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '15:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110111' }),
      {
        at: cc(FRIDAY, '18:00'),
        run: async () => {
          const before = evo.calls.length;
          const res = await agent.patch(`/api/admin/appointments/${b.x.id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot: '15:00' });
          assert.equal(res.status, 200, JSON.stringify(res.body));
          await pin(b.x.id, 'rescheduledAt', cc(FRIDAY, '18:00'));
          moveText = textOf(evo.calls.slice(before).filter(isSend)[0]);
        },
      },
    ]);
    const r = remindersFor(log, '04121110111');
    assert.deepEqual(r.map((x) => x.at), ['2026-11-20 19:00']);
    assert.match(r[0].text, /3:00 p\. m\./);
    assert.match(moveText, /Te recuerdo la noche anterior/);
  });

  it('admin moves Saturday 08:00 from 10:00 to 16:00: notice promises 2 h before, reminder at 14:00', async () => {
    const b = {};
    let moveText = null;
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '16:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110121' }),
      {
        at: cc(SATURDAY, '08:00'),
        run: async () => {
          const before = evo.calls.length;
          const res = await agent.patch(`/api/admin/appointments/${b.x.id}/reschedule`).set(CSRF).send({ date: SATURDAY, timeSlot: '16:00' });
          assert.equal(res.status, 200, JSON.stringify(res.body));
          await pin(b.x.id, 'rescheduledAt', cc(SATURDAY, '08:00'));
          moveText = textOf(evo.calls.slice(before).filter(isSend)[0]);
        },
      },
    ]);
    assert.deepEqual(remindersFor(log, '04121110121').map((x) => x.at), ['2026-11-20 19:00', '2026-11-21 14:00']);
    assert.match(moveText, /Te recuerdo 2 horas antes/);
  });

  it('admin moves Friday 19:30 to Sunday 10:00: reminder Saturday 19:00 (two days ahead is looked at)', async () => {
    const b = {};
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SUNDAY, '10:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110131' }),
      {
        at: cc(FRIDAY, '19:30'),
        run: async () => {
          const res = await agent.patch(`/api/admin/appointments/${b.x.id}/reschedule`).set(CSRF).send({ date: SUNDAY, timeSlot: '10:00' });
          assert.equal(res.status, 200, JSON.stringify(res.body));
          await pin(b.x.id, 'rescheduledAt', cc(FRIDAY, '19:30'));
        },
      },
    ], 20);
    assert.deepEqual(remindersFor(log, '04121110131').map((x) => x.at), ['2026-11-20 19:00', '2026-11-21 19:00']);
  });

  it('cancelled Friday 18:00: no 19:00 reminder; re-booked the same slot at 20:00: nothing on Saturday', async () => {
    const b = {};
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '11:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110141' }),
      {
        at: cc(FRIDAY, '18:00'),
        run: async () => {
          const res = await agent.patch(`/api/admin/appointments/${b.x.id}/cancel`).set(CSRF);
          assert.equal(res.status, 200, JSON.stringify(res.body));
        },
      },
      adminBookAt(b, 'y', cc(FRIDAY, '20:00'), { date: SATURDAY, timeSlot: '10:00', phone: '04121110141' }),
    ]);
    assert.deepEqual(remindersFor(log, '04121110141'), []);
    assert.doesNotMatch(b.y.confirmation, /Te escribo/);
  });
});

describe('timing: late confirmation after an outage', () => {
  it('booked Fri 20:00 while WhatsApp is down, back Sat 08:00: the late confirmation is not «that night», so the 16:00 reminder still goes', async () => {
    const b = {};
    const log = await simulate(cc(FRIDAY, '20:00'), cc(SATURDAY, '18:00'), [
      { at: cc(FRIDAY, '19:59'), run: async () => { evo.state = 'close'; } },
      adminBookAt(b, 'x', cc(FRIDAY, '20:00'), { date: SATURDAY, timeSlot: '18:00', phone: '04121110151' }),
      { at: cc(SATURDAY, '08:00'), run: async () => { evo.state = 'open'; } },
    ]);
    const mine = log.filter((s) => s.number === wa('04121110151'));
    assert.equal(b.x.whatsapp, 'queued');
    assert.equal(mine[0]?.at, '2026-11-21 08:00', 'the confirmation went out Saturday morning');
    // Per the spec, only a confirmation that reached her THAT NIGHT replaces the same-day reminder.
    assert.deepEqual(remindersFor(log, '04121110151').map((x) => x.at), ['2026-11-21 16:00']);
  });
});

describe('timing: settings changed mid-evening', () => {
  it('reminder hour moved 19:00 → 21:00 after the 19:00 reminders went out: no second reminder at 21:00', async () => {
    const b = {};
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '11:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '11:00', phone: '04121110161' }),
      { at: cc(FRIDAY, '19:30'), run: () => setPrefs({ reminderTime: '21:00' }) },
    ]);
    assert.deepEqual(remindersFor(log, '04121110161').map((x) => x.at), ['2026-11-20 19:00']);
  });

  it('reminder hour moved 21:00 → 16:00 at 17:00: tomorrow\'s reminders go at the next run, once', async () => {
    await setPrefs({ reminderTime: '21:00' });
    const b = {};
    const log = await simulate(cc(FRIDAY, '12:00'), cc(SATURDAY, '11:00'), [
      adminBookAt(b, 'x', cc(FRIDAY, '12:00'), { date: SATURDAY, timeSlot: '11:00', phone: '04121110171' }),
      { at: cc(FRIDAY, '17:05'), run: () => setPrefs({ reminderTime: '16:00' }) },
    ]);
    assert.deepEqual(remindersFor(log, '04121110171').map((x) => x.at), ['2026-11-20 17:10']);
  });
});
