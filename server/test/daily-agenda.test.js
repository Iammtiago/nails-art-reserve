import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

import { TODAY, resetData, startTestApp, stopTestApp } from './helpers.js';

const SECRET = 'cron-secret-de-prueba-1234567890';
let app;
let sent = [];

before(async () => {
  app = await startTestApp();
  process.env.CRON_SECRET = SECRET;
  process.env.DAILY_AGENDA_TO = 'duena@example.com';
  const { setMailTransport } = await import('../lib/mailer.js');
  setMailTransport({ sendMail: async (message) => sent.push(message) });
});

after(async () => {
  const { setMailTransport } = await import('../lib/mailer.js');
  setMailTransport(null);
  delete process.env.CRON_SECRET;
  delete process.env.DAILY_AGENDA_TO;
  await stopTestApp();
});

beforeEach(async () => {
  await resetData();
  sent = [];
});

const run = (query = '') => request(app).get(`/api/cron/daily-agenda${query}`).set('Authorization', `Bearer ${SECRET}`);

async function seedDay() {
  const { createAdminAppointment, createTimeBlock, cancelByAdmin } = await import('../services/appointment.service.js');
  const base = { serviceKey: 'manicura', date: TODAY };
  // Created out of order on purpose: the e-mail must sort them by start time.
  await createAdminAppointment({ ...base, timeSlot: '15:00', clientName: 'Luisa Tarde', clientPhone: '584141110003' }, { baseUrl: 'https://x.test' });
  await createAdminAppointment({ ...base, timeSlot: '11:00', clientName: 'Ana <Primera>', clientPhone: '584141110001' }, { baseUrl: 'https://x.test' });
  const gone = await createAdminAppointment({ ...base, timeSlot: '17:00', clientName: 'Cancelada', clientPhone: '584141110009' }, { baseUrl: 'https://x.test' });
  await cancelByAdmin(gone.id);
  await createAdminAppointment({ ...base, date: '2026-11-17', timeSlot: '09:00', clientName: 'Mañana', clientPhone: '584141110008' }, { baseUrl: 'https://x.test' });
  await createTimeBlock({ date: TODAY, start: '13:00', end: '14:00', reason: 'Almuerzo' });
  const { Client } = await import('../models/index.js');
  await Client.updateOne({ phone: '584141110003' }, { $set: { completedAppointments: 4, lastVisitDate: '2026-11-02' } });
}

describe('daily agenda e-mail', () => {
  it('refuses calls without the cron secret', async () => {
    assert.equal((await request(app).get('/api/cron/daily-agenda')).status, 401);
    assert.equal((await request(app).get('/api/cron/daily-agenda').set('Authorization', 'Bearer otra-cosa-larga-1234567')).status, 401);
    assert.equal(sent.length, 0);
  });

  it("lists today's appointments in order with service and extras, once per day", async () => {
    await seedDay();
    const res = await run();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { sent: true, date: TODAY, appointments: 2 });
    assert.equal(sent.length, 1);

    const mail = sent[0];
    assert.equal(mail.to, 'duena@example.com');
    assert.match(mail.subject, /2 citas/);
    const first = mail.text.indexOf('Ana <Primera>');
    const second = mail.text.indexOf('Luisa Tarde');
    assert.ok(first > 0 && second > first, 'first appointment first');
    assert.match(mail.text, /Servicio: Manicura/);
    assert.match(mail.text, /Clienta nueva: primera visita/);
    assert.match(mail.text, /Ha venido 4 veces/);
    assert.match(mail.text, /Almuerzo/);
    assert.doesNotMatch(mail.text, /Cancelada|Mañana ·/);
    assert.match(mail.html, /Ana &lt;Primera&gt;/, 'names are escaped in HTML');
    assert.doesNotMatch(mail.html, /<Primera>/);

    const again = await run();
    assert.deepEqual(again.body, { sent: false, reason: 'already_sent', date: TODAY });
    assert.equal(sent.length, 1, 'the cron firing twice does not send twice');

    const forced = await run('?force=1');
    assert.equal(forced.body.sent, true);
    assert.equal(sent.length, 2);
  });

  it('still writes on an empty day, and frees the day if sending fails', async () => {
    const { setMailTransport } = await import('../lib/mailer.js');
    setMailTransport({ sendMail: async () => { throw new Error('smtp down'); } });
    const failed = await run();
    assert.equal(failed.status, 500);

    setMailTransport({ sendMail: async (message) => sent.push(message) });
    const ok = await run();
    assert.equal(ok.body.sent, true, 'a failed send can be retried');
    assert.match(sent[0].subject, /no tienes citas/);
  });

  it('sends through Resend when RESEND_API_KEY is set', async () => {
    const { setMailTransport } = await import('../lib/mailer.js');
    const realFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
    };
    process.env.RESEND_API_KEY = 're_test_key';
    setMailTransport(null);
    try {
      const res = await run();
      assert.equal(res.body.sent, true, JSON.stringify(res.body));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.resend.com/emails');
      assert.equal(calls[0].init.headers.Authorization, 'Bearer re_test_key');
      const body = JSON.parse(calls[0].init.body);
      assert.deepEqual(body.to, ['duena@example.com']);
      assert.equal(body.from, 'Nails Art <onboarding@resend.dev>', 'shared sender when MAIL_FROM is empty');
      assert.match(body.subject, /Nails Art/);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.RESEND_API_KEY;
      setMailTransport({ sendMail: async (message) => sent.push(message) });
    }
  });
});
