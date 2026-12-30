// The email of the outage (cloudflare/alert.js), with a fake mailbox: nothing is sent for real.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';

import { ALERT_FROM, composeMail, readCheck, watchWhatsApp } from '../../cloudflare/alert.js';

const START = Date.parse('2026-12-30T15:00:00.000Z'); // 11:00 in Caracas
const MINUTE = 60_000;
const APP_URL = 'https://nails-art.arcus-systems.dev';
const UP = readCheck(200, '{"ok":true,"connection":"open"}');
const DOWN = readCheck(503, '{"ok":false,"alert":true,"connection":"close"}');

let inbox;
let failing;
let kept;
let minute;

/** One run of the job, 5 minutes after the one before. */
async function check(result, { to = 'dueno@example.com', mailer = true } = {}) {
  const now = START + minute * MINUTE;
  minute += 5;
  return watchWhatsApp({
    storage: { get: async (k) => structuredClone(kept.get(k)), put: async (k, v) => kept.set(k, structuredClone(v)), delete: async (k) => kept.delete(k) },
    mailer: mailer
      ? {
          send: async (mail) => {
            if (failing) throw Object.assign(new Error('nope'), { code: 'E_EMAIL_SENDING_NOT_READY' });
            inbox.push(mail);
          },
        }
      : undefined,
    to,
    appUrl: APP_URL,
    check: result,
    now,
  });
}
const run = async (result, times) => {
  for (let i = 0; i < times; i += 1) await check(result);
};
const subjects = () => inbox.map((mail) => mail.subject.replace('Nails Art: ', ''));

const ACTIVE = 'aviso de WhatsApp activado';
const FELL = 'se cayó el WhatsApp del salón';
const BACK = 'volvió el WhatsApp del salón';

describe('email when WhatsApp goes down', () => {
  beforeEach(() => {
    inbox = [];
    failing = false;
    kept = new Map();
    minute = 0;
  });

  it('reads the health check: up, down, turned off on purpose, or an API that broke', () => {
    assert.equal(UP.status, 'up');
    assert.deepEqual(DOWN, { status: 'down', connection: 'close' });
    // After the first hour the check answers 200 with ok:false: still down.
    assert.deepEqual(readCheck(200, '{"ok":false,"alert":false,"connection":"connecting"}'), { status: 'down', connection: 'connecting' });
    assert.equal(readCheck(200, '{"ok":true,"skipped":"disabled"}').status, 'off');
    assert.deepEqual(readCheck(500, '<html>'), { status: 'down', connection: 'error' });
    assert.deepEqual(readCheck(0, 'Durable Object reset'), { status: 'down', connection: 'error' });
    assert.equal(readCheck(200, 'null').status, 'down');
  });

  it('says once that the emails are on, and again only for another address', async () => {
    await run(UP, 3);
    assert.deepEqual(subjects(), [ACTIVE]);
    assert.deepEqual([inbox[0].to, inbox[0].from.email], ['dueno@example.com', ALERT_FROM]);
    await check(UP, { to: 'otro@example.com' });
    assert.deepEqual([subjects().length, inbox[1].to], [2, 'otro@example.com']);
  });

  it('one email at the third failed check, silence after it, and one when it comes back', async () => {
    await check(UP);
    await run(DOWN, 2);
    assert.deepEqual(subjects(), [ACTIVE]);
    await check(DOWN);
    assert.deepEqual(subjects(), [ACTIVE, FELL]);
    await run(DOWN, 20);
    assert.equal(inbox.length, 2);
    await run(UP, 5);
    assert.deepEqual(subjects(), [ACTIVE, FELL, BACK]);
    // It names when it started, in Caracas time: the first failed check was at 11:05.
    assert.match(inbox[1].text, /30 de diciembre.*11:05/);
    assert.match(inbox[2].text, /11:05/);
    // The next outage is a new one.
    await run(DOWN, 3);
    assert.equal(subjects().at(-1), FELL);
  });

  it('a short cut (Evolution waking up) sends nothing, however often it happens', async () => {
    await check(UP);
    for (let i = 0; i < 10; i += 1) {
      await run(DOWN, 2);
      await check(UP);
    }
    assert.deepEqual(subjects(), [ACTIVE]);
  });

  it('reminds once a day while it stays down', async () => {
    await run(DOWN, 3 + 2 * 24 * 12);
    assert.deepEqual(subjects(), [ACTIVE, FELL, FELL, FELL]);
  });

  it('an email that could not go out is tried again on the next check, with the outage counted from its start', async () => {
    await check(UP);
    failing = true;
    await run(DOWN, 4);
    assert.equal((await check(DOWN)).failed, 'E_EMAIL_SENDING_NOT_READY');
    failing = false;
    await run(DOWN, 3);
    assert.deepEqual(subjects(), [ACTIVE, FELL]);
    assert.match(inbox[1].text, /11:05/);

    failing = true;
    await run(UP, 2);
    failing = false;
    await run(UP, 2);
    assert.deepEqual(subjects(), [ACTIVE, FELL, BACK]);
  });

  it('turning WhatsApp off in the panel ends the outage without an email', async () => {
    await run(DOWN, 3);
    await check(readCheck(200, '{"ok":true,"skipped":"disabled"}'));
    await check(UP);
    assert.deepEqual(subjects(), [ACTIVE, FELL]);
  });

  it('without the address or the mail binding it says what is missing and sends nothing', async () => {
    assert.deepEqual((await check(DOWN, { to: ' ' })).missing, ['ALERT_EMAIL_TO']);
    assert.deepEqual((await check(DOWN, { to: '', mailer: false })).missing, ['ALERTS', 'ALERT_EMAIL_TO']);
    assert.deepEqual([inbox.length, kept.size], [0, 0]);
  });

  it('each kind of outage says what to do, with the link of the panel', () => {
    const text = (connection) => composeMail('down', { since: START, connection, now: START, appUrl: APP_URL }).text;
    assert.match(text('close'), /código QR/);
    assert.match(text('unreachable'), /Render/);
    assert.match(text('error'), /base de datos/);
    // The API failing does not prove WhatsApp is down: the subject does not say so.
    assert.doesNotMatch(composeMail('down', { since: START, connection: 'error', now: START, appUrl: APP_URL }).subject, /se cayó/);
    for (const connection of ['close', 'connecting', 'missing', 'unreachable', 'error']) assert.ok(text(connection).includes(`${APP_URL}/admin/whatsapp`));
  });

  it('the sender is the only one Cloudflare is told to allow, on the domain of the site', () => {
    const config = JSON.parse(readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    assert.deepEqual(config.send_email, [{ name: 'ALERTS', allowed_sender_addresses: [ALERT_FROM] }]);
    assert.equal(ALERT_FROM.split('@')[1], config.routes[0].pattern);
  });
});
