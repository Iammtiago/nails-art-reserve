// Análisis page: aggregated figures and the AI analysis (Gemini is always faked here: no
// request ever leaves the machine and no real key is used).

import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';

import { CSRF, resetData, startTestApp, stopTestApp } from './helpers.js';

const FAKE_KEY = 'clave-falsa-solo-para-pruebas';
let app;

before(async () => {
  app = await startTestApp();
});

after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.GEMINI_API_KEY;
  await stopTestApp();
});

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

// ---------- seeded agenda ----------
// «Today» in the tests is Monday 2026-11-16, 10:00 in Caracas. Range 30d = 2026-10-18..2026-11-16;
// the previous period is 2026-09-18..2026-10-17.

const PHONES = { ana: '584141111111', berta: '584142222222', carla: '584143333333', diana: '584144444444', eva: '584145555555' };
const NAMES = { ana: 'Ana Ruiz', berta: 'Berta Gómez', carla: 'Carla Díaz', diana: 'Diana Pérez', eva: 'Eva Torres' };
const SERVICES = {
  manicura: { serviceName: 'Manicura', durationMinutes: 60 },
  pedicura: { serviceName: 'Pedicura', durationMinutes: 60 },
  'manicura-pedicura': { serviceName: 'Manicura + pedicura', durationMinutes: 120 },
};
const CODES = ['ANAAAA', 'ANABBB', 'BERCCC', 'BERDDD', 'CARHHH', 'DIAEEE', 'ANAFFF', 'EVAGGG', 'BLKJJJ'];

function appointment({ who, service = 'manicura', date, time, status = 'confirmed', source = 'online', createdAt, code, extra = {} }) {
  const [h, m] = time.split(':').map(Number);
  const svc = SERVICES[service];
  const end = h * 60 + m + svc.durationMinutes;
  return {
    kind: 'booking',
    source,
    clientName: NAMES[who],
    clientPhone: PHONES[who],
    serviceKey: service,
    ...svc,
    date,
    timeSlot: time,
    endTime: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`,
    occupiedTicks: [time],
    holdsSlot: false,
    bookingCode: code,
    qrDataUrl: 'data:image/png;base64,AAAA',
    status,
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
    ...extra,
  };
}

async function seedAgenda() {
  const docs = [
    // Current period.
    appointment({ who: 'ana', date: '2026-11-02', time: '09:00', status: 'completed', createdAt: '2026-10-30T14:00:00Z', code: CODES[0] }), // lead 3
    appointment({ who: 'ana', service: 'pedicura', date: '2026-11-09', time: '10:00', source: 'admin', createdAt: '2026-11-09T12:00:00Z', code: CODES[1] }), // past, never marked: no-show, lead 0
    appointment({
      who: 'berta',
      service: 'manicura-pedicura',
      date: '2026-11-07',
      time: '15:00',
      status: 'completed',
      // 22:00 of Oct 31 in Caracas (already Nov 1 in UTC): lead 7 days, not 6.
      createdAt: '2026-11-01T02:00:00Z',
      code: CODES[2],
      extra: { rescheduleCount: 1, clientRescheduleCount: 1, rescheduledBy: 'client', rescheduledAt: new Date('2026-11-03T15:00:00Z'), previousDate: '2026-11-05', previousTimeSlot: '15:00' },
    }),
    appointment({ who: 'berta', date: '2026-11-14', time: '15:00', status: 'cancelled', createdAt: '2026-11-10T15:00:00Z', code: CODES[3] }), // lead 4
    appointment({ who: 'carla', date: '2026-11-16', time: '16:00', createdAt: '2026-11-15T15:00:00Z', code: CODES[4] }), // today: pending, lead 1
    // Future: only counts as «por delante».
    appointment({ who: 'diana', date: '2026-11-20', time: '09:00', createdAt: '2026-11-12T15:00:00Z', code: CODES[5] }),
    // Previous period: Ana already came, so she is a returning client.
    appointment({ who: 'ana', date: '2026-10-05', time: '09:00', status: 'completed', createdAt: '2026-10-01T15:00:00Z', code: CODES[6] }),
    appointment({ who: 'eva', date: '2026-10-10', time: '11:00', status: 'cancelled', createdAt: '2026-10-02T15:00:00Z', code: CODES[7] }),
    // A time block of the salon: never demand.
    {
      kind: 'block',
      source: 'admin',
      clientName: 'Horario ocupado',
      serviceKey: 'bloqueo',
      serviceName: 'Horario ocupado',
      durationMinutes: 180,
      date: '2026-11-10',
      timeSlot: '12:00',
      endTime: '15:00',
      occupiedTicks: ['12:00'],
      holdsSlot: false,
      bookingCode: CODES[8],
      status: 'confirmed',
      createdAt: new Date('2026-11-01T15:00:00Z'),
      updatedAt: new Date('2026-11-01T15:00:00Z'),
    },
  ];
  await mongoose.connection.collection('appointments').insertMany(docs);
}

// ---------- fake Gemini ----------

const realFetch = globalThis.fetch;
const gemini = { calls: [], reply: null };

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const GOOD_ANALYSIS = {
  summary: 'Fue un mes tranquilo con buena asistencia. Los lunes concentran la demanda.',
  findings: [
    { title: 'Los lunes mandan', detail: 'Tres de cada cuatro citas activas cayeron en lunes.' },
    { title: 'Asistencia alta', detail: 'Asistió el 67 % de las clientas con cita pasada.' },
    { title: 'Reservan con tiempo', detail: 'En promedio reservan con 3 días de anticipación.' },
  ],
  recommendations: [
    { title: 'Promo de sábado', detail: 'Ofrece un detalle a quien reserve sábado por la mañana.', priority: 'alta' },
    { title: 'Recordatorio el día antes', detail: 'Activa el recordatorio por WhatsApp para bajar inasistencias.', priority: 'media' },
    { title: 'Impulsa la pedicura', detail: 'Combínala con la manicura en un paquete.', priority: 'baja' },
  ],
  alerts: [{ title: 'Una inasistencia', detail: 'Hubo 1 cita pasada sin marcar.' }],
};

function interaction(text, status = 'completed') {
  return {
    id: 'int_prueba',
    object: 'interaction',
    status,
    steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }],
    usage: { total_tokens: 100 },
  };
}

beforeEach(async () => {
  await resetData();
  gemini.calls = [];
  gemini.reply = () => json(200, interaction(JSON.stringify(GOOD_ANALYSIS)));
  process.env.GEMINI_API_KEY = FAKE_KEY;
  globalThis.fetch = async (url, init = {}) => {
    const { GEMINI_URL } = await import('../services/insights.service.js');
    if (String(url) !== GEMINI_URL) throw new Error(`Unexpected network call in tests: ${url}`);
    gemini.calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body), raw: init.body });
    return gemini.reply(init);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.ENFORCE_RATE_LIMIT;
});

// ---------- tests ----------

describe('GET /api/admin/analytics', () => {
  it('requires an admin session', async () => {
    const res = await request(app).get('/api/admin/analytics?range=30d');
    assert.equal(res.status, 401);
    const post = await request(app).post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(post.status, 401);
    const saved = await request(app).get('/api/admin/analytics/insights?range=30d');
    assert.equal(saved.status, 401);
  });

  it('validates the range', async () => {
    const agent = await loginAgent();
    const bad = await agent.get('/api/admin/analytics?range=7d');
    assert.equal(bad.status, 422);
    assert.equal(bad.body.code, 'VALIDATION');
    const badPost = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: 'siempre' });
    assert.equal(badPost.status, 422);
    const extra = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d', prompt: 'hola' });
    assert.equal(extra.status, 422, 'unknown fields are rejected');
    const missing = await agent.post('/api/admin/analytics/insights').set(CSRF).send({});
    assert.equal(missing.status, 422);
    assert.equal(gemini.calls.length, 0);
  });

  it('defaults to 30 days and returns zeros without appointments', async () => {
    const agent = await loginAgent();
    const res = await agent.get('/api/admin/analytics');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.range, '30d');
    assert.deepEqual(res.body.period, { from: '2026-10-18', to: '2026-11-16' });
    assert.equal(res.body.totals.appointments, 0);
    assert.equal(res.body.totals.attendanceRate, null);
    assert.equal(res.body.trend.appointments, null);
    assert.equal(res.body.leadTime.averageDays, null);
    assert.deepEqual(res.body.clients, { total: 0, new: 0, returning: 0, newShare: null });
    assert.equal(res.body.byWeekday.length, 7);
    assert.equal(res.body.byWeekday[0].label, 'Lunes');
    assert.equal(res.body.byWeekday[6].isOpen, false, 'Sunday is closed by default');
  });

  it('aggregates the seeded agenda correctly', async () => {
    await seedAgenda();
    const agent = await loginAgent();
    const res = await agent.get('/api/admin/analytics?range=30d');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const s = res.body;

    assert.deepEqual(s.previousPeriod, { from: '2026-09-18', to: '2026-10-17' });
    assert.deepEqual(s.totals, {
      appointments: 5,
      completed: 2,
      cancelled: 1,
      noShow: 1,
      pending: 1,
      attendanceRate: 0.667,
      cancellationRate: 0.2,
      noShowRate: 0.333,
    });
    assert.equal(s.previous.appointments, 2);
    assert.equal(s.previous.completed, 1);
    assert.equal(s.previous.cancelled, 1);
    assert.equal(s.previous.attendanceRate, 1);
    assert.equal(s.trend.appointments, 1.5);
    assert.equal(s.trend.completed, 1);
    assert.equal(s.trend.cancelled, 0);
    assert.equal(s.trend.attendanceRate, -0.333);

    assert.deepEqual(
      s.byService.map((x) => [x.key, x.count, x.minutes, x.cancelled, x.completed, x.noShow]),
      [
        ['manicura', 2, 120, 1, 1, 0],
        ['manicura-pedicura', 1, 120, 0, 1, 0],
        ['pedicura', 1, 60, 0, 0, 1],
      ],
    );
    assert.equal(s.byService[0].share, 0.5);

    const weekday = Object.fromEntries(s.byWeekday.map((d) => [d.label, d.count]));
    assert.equal(weekday.Lunes, 3);
    assert.equal(weekday['Sábado'], 1, 'the cancelled Saturday does not count');
    assert.equal(weekday.Martes, 0, 'the time block of Tuesday does not count');

    const hours = Object.fromEntries(s.byHour.map((h) => [h.hour, h.count]));
    assert.equal(hours[9], 1);
    assert.equal(hours[10], 1);
    assert.equal(hours[12], 0, 'the 12:00 time block does not count');
    assert.equal(hours[15], 1);
    assert.equal(hours[16], 1);
    assert.ok(s.byHour.some((h) => h.hour === 8), 'opening hours with no appointments still show');

    assert.deepEqual(s.busiestDays[0], { date: '2026-11-07', dayOfWeek: 6, count: 1, minutes: 120 });
    assert.deepEqual(s.clients, { total: 3, new: 2, returning: 1, newShare: 0.667 });
    assert.deepEqual(s.leadTime, { averageDays: 3, sameDay: 1, oneToTwoDays: 1, threeToSevenDays: 3, moreThanWeek: 0 });
    assert.deepEqual(s.reschedules, { appointments: 1, moves: 1, lastByClient: 1, lastBySalon: 0, rate: 0.2 });
    assert.deepEqual(s.sources, { online: 4, admin: 1, onlineShare: 0.8 });
    // 25 open days (Mon–Sat) × 540 min, minus the 180 min the salon blocked for itself;
    // 300 min booked by appointments that were not cancelled.
    assert.deepEqual(s.occupancy, { bookedMinutes: 300, capacityMinutes: 13_320, blockedMinutes: 180, rate: 0.023 });
    assert.equal(s.upcoming.appointments, 1);

    const text = JSON.stringify(s);
    for (const name of Object.values(NAMES)) assert.equal(text.includes(name), false, `no client names (${name})`);
    for (const phone of Object.values(PHONES)) assert.equal(text.includes(phone), false, `no phones (${phone})`);
    for (const code of CODES) assert.equal(text.includes(code), false, `no booking codes (${code})`);
  });

  it('a client whose only earlier appointment was cancelled is new, not returning', async () => {
    await seedAgenda();
    // Eva cancelled on Oct 10 (previous period) and books again now.
    await mongoose.connection
      .collection('appointments')
      .insertOne(appointment({ who: 'eva', date: '2026-11-03', time: '11:00', status: 'completed', createdAt: '2026-11-01T15:00:00Z', code: 'EVAKKK' }));
    const agent = await loginAgent();
    const res = await agent.get('/api/admin/analytics?range=30d');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.clients, { total: 4, new: 3, returning: 1, newShare: 0.75 });
  });

  it('a released time block gives its time back to the capacity', async () => {
    await seedAgenda();
    await mongoose.connection.collection('appointments').updateOne({ bookingCode: CODES[8] }, { $set: { status: 'cancelled' } });
    const agent = await loginAgent();
    const res = await agent.get('/api/admin/analytics?range=30d');
    assert.equal(res.status, 200);
    assert.equal(res.body.occupancy.capacityMinutes, 13_500);
    assert.equal(res.body.occupancy.blockedMinutes, 0);
  });

  it('a longer range takes in the older appointments', async () => {
    await seedAgenda();
    const agent = await loginAgent();
    const res = await agent.get('/api/admin/analytics?range=90d');
    assert.equal(res.status, 200);
    assert.equal(res.body.totals.appointments, 7);
    assert.equal(res.body.clients.total, 4);
    assert.equal(res.body.clients.returning, 0);
  });
});

describe('POST /api/admin/analytics/insights', () => {
  // Gemini is only asked about a period that has appointments.
  beforeEach(seedAgenda);

  it('without GEMINI_API_KEY answers 503 AI_NOT_CONFIGURED and never calls Google', async () => {
    delete process.env.GEMINI_API_KEY;
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'AI_NOT_CONFIGURED');
    assert.match(res.body.error, /GEMINI_API_KEY/);
    assert.match(res.body.error, /Vercel/);
    const saved = await agent.get('/api/admin/analytics/insights?range=30d');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { configured: false, insight: null });
    assert.equal(gemini.calls.length, 0);
  });

  it('asks Gemini with aggregated numbers only and returns the structured analysis', async () => {
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { insight } = res.body;
    assert.equal(insight.summary, GOOD_ANALYSIS.summary);
    assert.equal(insight.findings.length, 3);
    assert.equal(insight.recommendations[0].priority, 'alta');
    assert.equal(insight.alerts.length, 1);
    assert.equal(insight.cached, false);
    assert.equal(insight.model, 'gemini-3.5-flash-lite');
    assert.deepEqual(insight.period, { from: '2026-10-18', to: '2026-11-16' });
    assert.ok(insight.generatedAt);

    assert.equal(gemini.calls.length, 1);
    const call = gemini.calls[0];
    assert.equal(call.headers['x-goog-api-key'], FAKE_KEY, 'the key travels in the header');
    assert.equal(call.url.includes(FAKE_KEY), false, 'never in the URL');
    assert.equal(call.raw.includes(FAKE_KEY), false, 'never in the body');
    assert.equal(call.body.model, 'gemini-3.5-flash-lite');
    assert.equal(call.body.store, false);
    assert.equal(call.body.response_format.mime_type, 'application/json');
    assert.deepEqual(call.body.response_format.schema.required, ['summary', 'findings', 'recommendations', 'alerts']);
    assert.ok(call.body.input.includes('{"dia":"Lunes","abierto":true,"citas":3,"minutos":180}'), 'the aggregated figures are sent');

    // Privacy: nothing about a client in what Google receives.
    for (const name of Object.values(NAMES)) {
      for (const word of name.split(' ')) assert.equal(new RegExp(`\\b${word}\\b`, 'i').test(call.raw), false, `no client names (${word})`);
    }
    for (const phone of Object.values(PHONES)) {
      assert.equal(call.raw.includes(phone), false, `no phones (${phone})`);
      assert.equal(call.raw.includes(phone.slice(2)), false, `no local phones (${phone})`);
    }
    for (const code of CODES) assert.equal(call.raw.includes(code), false, `no booking codes (${code})`);
    assert.equal(/\b[0-9a-f]{24}\b/.test(call.raw), false, 'no appointment ids');
  });

  it('reuses the saved analysis (no quota spent) until «Regenerar»', async () => {
    const agent = await loginAgent();
    const first = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(first.status, 200);
    assert.equal(gemini.calls.length, 1);

    const again = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(again.status, 200);
    assert.equal(again.body.insight.cached, true);
    assert.equal(again.body.insight.summary, GOOD_ANALYSIS.summary);
    assert.equal(again.body.insight.generatedAt, first.body.insight.generatedAt);
    assert.equal(gemini.calls.length, 1, 'cache hit: Gemini is not called');

    const saved = await agent.get('/api/admin/analytics/insights?range=30d');
    assert.equal(saved.body.configured, true);
    assert.equal(saved.body.insight.summary, GOOD_ANALYSIS.summary);
    assert.equal(gemini.calls.length, 1);

    // Another period has its own analysis.
    const other = await agent.get('/api/admin/analytics/insights?range=90d');
    assert.equal(other.body.insight, null);

    const fresh = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d', refresh: true });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.body.insight.cached, false);
    assert.equal(gemini.calls.length, 2, '«Regenerar» asks again');
  });

  it('the saved analysis expires after 6 hours', async () => {
    const agent = await loginAgent();
    await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    const { setFixedInstant } = await import('../lib/clock.js');
    const { NOW_ISO } = await import('./helpers.js');
    // 17:00 in Caracas, same day: past the 6 hours.
    setFixedInstant('2026-11-16T21:00:00.000Z');
    try {
      const saved = await agent.get('/api/admin/analytics/insights?range=30d');
      assert.equal(saved.body.insight, null);
      const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
      assert.equal(res.body.insight.cached, false);
      assert.equal(gemini.calls.length, 2);
    } finally {
      setFixedInstant(NOW_ISO);
    }
  });

  it('a Gemini 429 becomes a friendly AI_QUOTA error and nothing is saved', async () => {
    gemini.reply = () => json(429, { error: { code: 429, message: 'Resource exhausted', status: 'RESOURCE_EXHAUSTED' } });
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 429);
    assert.equal(res.body.code, 'AI_QUOTA');
    assert.match(res.body.error, /cuota gratuita/);
    const saved = await agent.get('/api/admin/analytics/insights?range=30d');
    assert.equal(saved.body.insight, null);
  });

  it('a malformed or blocked reply becomes AI_BAD_OUTPUT', async () => {
    const agent = await loginAgent();
    const replies = [
      () => json(200, interaction('esto no es JSON')),
      () => json(200, interaction(JSON.stringify({ summary: 'Solo un resumen' }))),
      () => json(200, interaction(JSON.stringify({ ...GOOD_ANALYSIS, findings: [] }))),
      () => json(200, { id: 'x', status: 'failed', steps: [] }),
      () => json(200, { id: 'x', status: 'completed', steps: [] }),
      () => new Response('<html>oops</html>', { status: 200 }),
    ];
    for (const reply of replies) {
      gemini.reply = reply;
      const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
      assert.equal(res.status, 502, JSON.stringify(res.body));
      assert.equal(res.body.code, 'AI_BAD_OUTPUT');
    }
    const saved = await agent.get('/api/admin/analytics/insights?range=30d');
    assert.equal(saved.body.insight, null);
  });

  it('accepts a reply wrapped in a code fence and trims long lists', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ title: `Hallazgo ${i + 1}`, detail: 'Detalle.' }));
    gemini.reply = () => json(200, interaction(`\`\`\`json\n${JSON.stringify({ ...GOOD_ANALYSIS, findings: many })}\n\`\`\``));
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.insight.findings.length, 5);
  });

  it('a rejected key says so (AI_KEY_INVALID)', async () => {
    gemini.reply = () => json(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AI_KEY_INVALID');
  });

  it('limits calls to Gemini to 10 per hour per account (cache hits are free)', async () => {
    const agent = await loginAgent();
    process.env.ENFORCE_RATE_LIMIT = '1';
    for (let i = 0; i < 10; i += 1) {
      const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d', refresh: true });
      assert.equal(res.status, 200, `call ${i + 1}: ${JSON.stringify(res.body)}`);
    }
    const cached = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(cached.status, 200, 'a saved analysis is still served');
    assert.equal(cached.body.insight.cached, true);
    const blocked = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d', refresh: true });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.equal(gemini.calls.length, 10);
  });

  it('an empty period answers AI_NO_DATA without calling Gemini or using the hourly limit', async () => {
    await resetData();
    const agent = await loginAgent();
    process.env.ENFORCE_RATE_LIMIT = '1';
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d', refresh: true });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'AI_NO_DATA');
    assert.equal(gemini.calls.length, 0);
    const { RateLimit } = await import('../models/index.js');
    assert.equal(await RateLimit.countDocuments({ key: /^ai-insights:/ }), 0);
  });

  it('an unknown GEMINI_MODEL says so (AI_MODEL_INVALID)', async () => {
    gemini.reply = () => json(404, { error: { code: 404, message: 'models/gemini-que-no-existe is not found.', status: 'NOT_FOUND' } });
    const agent = await loginAgent();
    const res = await agent.post('/api/admin/analytics/insights').set(CSRF).send({ range: '30d' });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AI_MODEL_INVALID');
    assert.match(res.body.error, /GEMINI_MODEL/);
  });

  it('never calls Gemini when the request has no time left before maxDuration', async () => {
    const { generateInsight, AI_REQUEST_BUDGET_MS } = await import('../services/insights.service.js');
    await assert.rejects(generateInsight({ range: '30d', adminId: 'x', receivedAt: Date.now() - AI_REQUEST_BUDGET_MS }), (error) => {
      assert.equal(error.code, 'AI_TIMEOUT');
      return true;
    });
    assert.equal(gemini.calls.length, 0);
  });

  it('caps the wait for Gemini to what is left of the request budget', async () => {
    let waited = null;
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const started = Date.now();
        init.signal.addEventListener('abort', () => {
          waited = Date.now() - started;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const { generateInsight, AI_REQUEST_BUDGET_MS } = await import('../services/insights.service.js');
    // Only ~2.5 s of the budget left (minus the 1 s kept to save and reply).
    const receivedAt = Date.now() - (AI_REQUEST_BUDGET_MS - 3_500);
    await assert.rejects(generateInsight({ range: '30d', adminId: 'x', receivedAt }), (error) => error.code === 'AI_TIMEOUT');
    assert.ok(waited !== null && waited < 3_000, `waited ${waited} ms`);
  });

  it('gives up after the timeout (AI_TIMEOUT)', async () => {
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      });
    const { requestGemini } = await import('../services/insights.service.js');
    await assert.rejects(requestGemini({ apiKey: FAKE_KEY, model: 'gemini-3.5-flash-lite', payload: {}, timeoutMs: 30 }), (error) => {
      assert.equal(error.code, 'AI_TIMEOUT');
      assert.equal(error.status, 504);
      return true;
    });
  });
});
