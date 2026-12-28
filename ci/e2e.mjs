// Throwaway check: every function of the site against the real Worker, with invented data, an empty
// MongoDB and a fake Evolution. Nothing here can reach the salon.
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';

const BASE = 'http://localhost:8791';
const PASS = process.env.ADMIN_PASSWORD;
const db = (await new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27099').connect()).db('salon');
const oid = (id) => new mongoose.mongo.ObjectId(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fake Evolution
const evo = { state: 'open', calls: [], webhook: null };
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null;
    evo.calls.push({ method: req.method, url: req.url, body, key: req.headers.apikey });
    const send = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.url.includes('/connectionState/')) return send({ instance: { state: evo.state } });
    if (req.url.includes('/fetchInstances')) return send([{ name: 'nails-art', ownerJid: '584140000099@s.whatsapp.net', profileName: 'Salon inventado' }]);
    if (req.url.includes('/webhook/set/')) { evo.webhook = body.webhook.url; return send({ ok: true }); }
    if (req.url.includes('/instance/connect/')) return send({ base64: 'data:image/png;base64,AAAA', pairingCode: 'ABCD1234' });
    if (req.url.includes('/logout/')) { evo.state = 'close'; return send({ ok: true }); }
    if (req.url.includes('/message/')) return send({ key: { id: `fake-${evo.calls.length}` } });
    return send({ message: 'not found' }, 404);
  });
}).listen(8099);
const messages = (from = 0) => evo.calls.slice(from).filter((c) => c.url.includes('/message/'));
function pngSize(base64) { const b = Buffer.from(base64, 'base64'); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; }

// ---- client
let cookie = '';
async function call(method, path, body, { status = 200, headers = {}, anon = false } = {}) {
  const started = Date.now();
  const r = await fetch(BASE + path, {
    method, redirect: 'manual',
    headers: { 'x-requested-with': 'nails-art', ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie && !anon ? { cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  if (set.length && !anon) cookie = [...new Map([...cookie.split('; ').filter(Boolean), ...set].map((c) => [c.split('=')[0], c])).values()].join('; ');
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (status !== null) assert.equal(r.status, status, `${method} ${path} -> ${r.status} ${text.slice(0, 300)}`);
  return { status: r.status, json, text, ms: Date.now() - started };
}
let bad = 0;
async function ck(name, fn) {
  try { const note = await fn(); console.log(`OK    ${name}${note ? `  [${note}]` : ''}`); }
  catch (e) { bad += 1; console.log(`FALLA ${name}\n      ${String(e.message).slice(0, 700)}`); }
}
const cron = (c) => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(c)}`).then((r) => r.text());
const caracas = (ms) => new Date(ms - 4 * 3600_000).toISOString();
const today = caracas(Date.now()).slice(0, 10);
const S = {};

// ---- public site
await ck('portal: paginas publicas', async () => { for (const p of ['/', '/admin', '/admin/citas', '/logo.png']) await call('GET', p); });
await ck('portal: ajustes', async () => { const { json } = await call('GET', '/api/settings'); assert.ok(json.settings.services.length); S.service = json.settings.services[0].key; S.long = json.settings.services.at(-1).key; });
await ck('portal: dias y horas', async () => {
  const { json } = await call('GET', `/api/appointments/days?service=${S.service}`);
  S.days = json.days.filter((d) => d.status === 'available' && d.date > today).map((d) => d.date);
  assert.ok(S.days.length > 5);
  S.tomorrow = S.days[0];
  const a = await call('GET', `/api/appointments/availability?date=${S.days[2]}&service=${S.service}`);
  S.slots = a.json.slots.filter((s) => s.available).map((s) => s.time);
  assert.ok(S.slots.length > 6);
});
const book = (o, opt) => call('POST', '/api/appointments', { serviceKey: S.service, date: S.days[2], timeSlot: S.slots[0], clientName: 'Ana Inventada', clientPhone: '0414 000 0001', ...o }, { anon: true, ...opt });
await ck('reservar: cita y ticket completo por WhatsApp', async () => {
  const n = evo.calls.length;
  const { json, ms } = await book({}, { status: 201 });
  S.a = json.appointment; assert.match(S.a.bookingCode, /^[A-Z0-9]{6}$/); assert.equal(json.whatsapp, 'sent');
  const [m] = messages(n); assert.ok(m.url.includes('sendMedia'));
  const size = pngSize(m.body.media); assert.equal(size, '1080x1620');
  assert.equal(m.body.number, '584140000001'); assert.ok(m.body.caption.includes('Ana'));
  return `${size}, ${ms} ms en total`;
});
await ck('reservar: 5 a la vez por la misma hora, solo entra 1', async () => {
  const r = await Promise.all([1, 2, 3, 4, 5].map((i) => book({ timeSlot: S.slots[4], clientName: 'Bea Inventada', clientPhone: `0414 000 001${i}` }, { status: null })));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409, 409, 409, 409]);
});
await ck('reservar: hora ocupada responde 409', async () => { const r = await book({ clientPhone: '0414 000 0020' }, { status: 409 }); assert.equal(r.json.error?.code ?? r.json.code, 'SLOT_TAKEN'); });
await ck('reservar: datos malos responden 422', () => book({ clientPhone: '12' }, { status: 422 }).then(() => ''));
await ck('mis citas: buscar por telefono', async () => { const { json } = await call('GET', '/api/appointments/by-phone/04140000001', null, { anon: true }); assert.equal(json.appointments.length, 1); });
await ck('reagendar (clienta): misma cita, codigo y aviso con ticket', async () => {
  const n = evo.calls.length;
  const { json } = await call('PATCH', `/api/appointments/${S.a.id}/reschedule`, { phone: '04140000001', date: S.days[3], timeSlot: S.slots[2] }, { anon: true });
  const row = await db.collection('appointments').findOne({ _id: oid(S.a.id) }); assert.equal(row.bookingCode, S.a.bookingCode); assert.equal(row.date, S.days[3]); assert.equal(json.whatsapp, 'sent');
  assert.equal(pngSize(messages(n)[0].body.media), '1080x1620');
});
await ck('cancelar (clienta): otro telefono no puede', async () => { const r = await call('PATCH', `/api/appointments/${S.a.id}/cancel`, { phone: '04149999999' }, { anon: true, status: null }); assert.ok([403, 404].includes(r.status), String(r.status)); });
await ck('cancelar (clienta): cancela, avisa y libera la hora', async () => {
  const n = evo.calls.length;
  const { json } = await call('PATCH', `/api/appointments/${S.a.id}/cancel`, { phone: '04140000001' }, { anon: true });
  assert.equal(json.appointment.status, 'cancelled'); assert.equal(json.whatsapp, 'sent'); assert.ok(messages(n)[0].url.includes('sendText'));
  const { json: v } = await call('GET', `/api/appointments/availability?date=${S.days[3]}&service=${S.service}`);
  assert.ok(v.slots.find((s) => s.time === S.slots[2]).available);
});

// ---- panel
await ck('panel: sin sesion responde 401', async () => { for (const p of ['/api/admin/appointments', '/api/admin/clients', '/api/admin/whatsapp', '/api/admin/accounts']) await call('GET', p, null, { anon: true, status: 401 }); });
await ck('panel: sin cabecera propia no deja escribir (CSRF)', async () => { const r = await call('POST', '/api/auth/login', { username: 'prueba', password: PASS }, { anon: true, status: null, headers: { 'x-requested-with': '' } }); assert.equal(r.status, 403); });
await ck('panel: clave mala responde 401', () => call('POST', '/api/auth/login', { username: 'prueba', password: 'no-es-esta' }, { anon: true, status: 401 }).then(() => ''));
await ck('panel: entrar', async () => { await call('POST', '/api/auth/login', { username: 'prueba', password: PASS }); const { json } = await call('GET', '/api/auth/session'); assert.equal(json.admin.username, 'prueba'); });
const adminBook = (o, opt) => call('POST', '/api/admin/appointments', { serviceKey: S.service, date: S.days[4], timeSlot: '07:00', clientName: 'Carla Inventada', clientPhone: '0414 000 0030', ...o }, { status: 201, ...opt });
await ck('citas: cita manual fuera de horario', async () => { const n = evo.calls.length; const { json } = await adminBook(); S.b = json.appointment; assert.equal(json.whatsapp, 'sent'); assert.equal(pngSize(messages(n)[0].body.media), '1080x1620'); });
await ck('citas: listas y busqueda', async () => {
  for (const view of ['all', 'today', 'completed', 'cancelled', 'upcoming']) await call('GET', `/api/admin/appointments?view=${view}`);
  const { json } = await call('GET', '/api/admin/appointments?view=all&q=inventada%20carla'); assert.equal(json.items.length, 1);
});
await ck('citas: ticket con QR', async () => { const { json } = await call('GET', `/api/admin/appointments/${S.b.id}/ticket`); assert.ok(json.ticket.qrDataUrl.startsWith('data:image/png')); assert.ok(json.ticket.qrText.includes(S.b.bookingCode)); });
await ck('citas: reagendar desde el panel', async () => { const { json } = await call('PATCH', `/api/admin/appointments/${S.b.id}/reschedule`, { date: S.days[5], timeSlot: '07:15' }); assert.equal(json.appointment.timeSlot, '07:15'); });
await ck('citas: apartar y soltar un horario', async () => {
  const { json } = await call('POST', '/api/admin/time-blocks', { date: S.days[5], start: '15:00', end: '16:30', reason: 'Almuerzo' }, { status: 201 });
  const r = await adminBook({ date: S.days[5], timeSlot: '15:30', clientPhone: '0414 000 0031' }, { status: 409 }); assert.ok(r);
  await call('PATCH', `/api/admin/appointments/${json.block.id}/cancel`);
});
await ck('citas: cancelar desde el panel', async () => { const { json } = await call('PATCH', `/api/admin/appointments/${S.b.id}/cancel`); assert.equal(json.appointment.status, 'cancelled'); assert.equal(json.whatsapp, 'sent'); });
await ck('calendario: mes y dias bloqueados', async () => {
  await call('POST', '/api/admin/blocked-dates', { date: S.days[6], reason: 'Feriado' }, { status: 201 });
  const { json } = await call('GET', `/api/admin/calendar?from=${S.days[0]}&to=${S.days[8]}`); assert.ok(json.days.find((d) => d.date === S.days[6]).blocked);
  const { json: v } = await call('GET', `/api/appointments/availability?date=${S.days[6]}&service=${S.service}`); assert.equal(v.bookable, false);
  await call('DELETE', `/api/admin/blocked-dates/${S.days[6]}`);
});
// An appointment of today, about 70 minutes ahead, as if booked three days ago.
const soon = caracas(Math.ceil((Date.now() + 55 * 60_000) / 900_000) * 900_000);
await ck('hoy: cita de hoy', async () => {
  assert.equal(soon.slice(0, 10), today, 'corre demasiado tarde en el dia');
  const { json } = await adminBook({ date: today, timeSlot: soon.slice(11, 16), clientName: 'Dana Inventada', clientPhone: '0414 000 0040' }); S.c = json.appointment;
  await db.collection('appointments').updateOne({ _id: oid(S.c.id) }, { $set: { createdAt: new Date(Date.now() - 3 * 86400_000) } });
});
await ck('escaner: codigo, asistio y quitar asistencia', async () => {
  let r = await call('POST', '/api/appointments/verify', { code: S.c.bookingCode.toLowerCase() }); assert.equal(r.json.canMarkAttended, true);
  r = await call('POST', '/api/appointments/verify', { code: S.c.bookingCode, markAttended: true }); assert.equal(r.json.appointment.status, 'completed');
  r = await call('PATCH', `/api/admin/appointments/${S.c.id}/reopen`); assert.equal(r.json.appointment.status, 'confirmed');
  r = await call('PATCH', `/api/admin/appointments/${S.c.id}/complete`); assert.equal(r.json.appointment.status, 'completed');
  await call('PATCH', `/api/admin/appointments/${S.c.id}/reopen`);
  await call('POST', '/api/appointments/verify', { code: 'ZZZZZZ' }, { status: 404 });
});
await ck('clientes: lista, historial y editar', async () => {
  const { json } = await call('GET', '/api/admin/clients?q=dana'); assert.equal(json.items.length, 1); const id = json.items[0].id;
  await call('GET', `/api/admin/clients/${id}`);
  const r = await call('PATCH', `/api/admin/clients/${id}`, { name: 'Dana Corregida', phone: '0414 000 0041' }); assert.equal(r.json.client.name, 'Dana Corregida');
  const row = await db.collection('appointments').findOne({ _id: oid(S.c.id) }); assert.equal(row.clientPhone, '584140000041');
  await call('PATCH', `/api/admin/clients/${id}`, { name: 'Dana Corregida', phone: '0414 000 0001' }, { status: 409 });
});
await ck('analisis: los tres periodos', async () => { for (const r of ['30d', '90d', '365d']) await call('GET', `/api/admin/analytics?range=${r}`); await call('GET', '/api/admin/analytics/insights?range=30d'); });
await ck('analisis con IA: sin clave avisa y no rompe', async () => { const r = await call('POST', '/api/admin/analytics/insights', { range: '30d' }, { status: 503 }); return r.json.error?.code || r.json.code; });
await ck('cuentas: crear, clave, borrar', async () => {
  const { json } = await call('POST', '/api/admin/accounts', { username: 'segunda', password: 'inventada-1', passwordConfirm: 'inventada-1' }, { status: 201 });
  await call('PATCH', `/api/admin/accounts/${json.account.id}/password`, { password: 'inventada-2', passwordConfirm: 'inventada-2' });
  await call('POST', '/api/auth/login', { username: 'segunda', password: 'inventada-2' }, { anon: true });
  await call('DELETE', `/api/admin/accounts/${json.account.id}`);
  const list = await call('GET', '/api/admin/accounts'); assert.equal(list.json.items.length, 1);
});
await ck('superadmin: clave mala 401 y sin activarlo no borra', async () => { await call('POST', '/api/admin/super/unlock', { key: 'no-es-esta' }, { status: 401 }); await call('DELETE', `/api/admin/super/appointments/${S.c.id}`, null, { status: 403 }); assert.equal((await call('GET', '/api/admin/super')).json.active, false); });
await ck('configuracion: guardar negocio, servicios (nombre largo), horario y colores', async () => {
  const { json } = await call('GET', '/api/admin/settings'); const s = json.settings;
  const name = 'Manicura con esmaltado semipermanente y diseño';
  const r = await call('PUT', '/api/settings', { businessName: 'Salon Inventado', services: s.services.map((x, i) => (i ? x : { ...x, name })), workingHours: s.workingHours, themeColors: s.themeColors, booking: s.booking });
  assert.equal(r.json.settings.services[0].name, name); assert.equal((await call('GET', '/api/settings', null, { anon: true })).json.settings.businessName, 'Salon Inventado');
});
await ck('configuracion: logo propio sale en el ticket', async () => {
  const px = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await call('PUT', '/api/settings', { logoUrl: `data:image/png;base64,${px}` });
  const n = evo.calls.length; const { json } = await adminBook({ date: S.days[7], clientPhone: '0414 000 0050' }); assert.equal(json.whatsapp, 'sent');
  assert.equal(pngSize(messages(n)[0].body.media), '1080x1620'); await call('PUT', '/api/settings', { logoUrl: '/logo.png' });
});

// ---- WhatsApp
await ck('whatsapp: panel, pendientes y mensaje de prueba', async () => {
  const { json } = await call('GET', '/api/admin/whatsapp'); S.wa = json; await call('GET', '/api/admin/whatsapp/pending');
  const n = evo.calls.length; await call('POST', '/api/admin/whatsapp/test', { phone: '0414 000 0060' }); assert.equal(messages(n).length, 1);
  assert.ok(evo.calls.every((c) => c.key === 'clave-inventada-de-evolution'));
});
await ck('whatsapp: caido, la reserva no se pierde y la tarea la manda despues', async () => {
  evo.state = 'close'; const { json } = await adminBook({ date: S.days[8], clientPhone: '0414 000 0070' }); assert.equal(json.whatsapp, 'queued');
  evo.state = 'open'; const n = evo.calls.length; await cron('*/10 * * * *');
  const m = messages(n).find((x) => x.body.number === '584140000070'); assert.ok(m, 'no salio'); assert.equal(pngSize(m.body.media), '1080x1620');
});
await ck('tarea cada 10 min: recordatorio de hoy y registro del webhook', async () => {
  await call('PUT', '/api/settings', { notifications: { reminders: true, reminderMode: 'before', reminderMinutes: 120 } });
  await cron('*/10 * * * *');
  const mine = messages().filter((x) => x.body.number === '584140000041'); assert.equal(mine.length, 1, `salieron ${mine.length}`); assert.ok(/recorda|cita/i.test(mine[0].body.text));
  const again = evo.calls.length; await cron('*/10 * * * *'); assert.equal(messages(again).length, 0, 'se repitio');
  assert.ok(evo.webhook?.includes('/api/webhooks/whatsapp/'));
});
await ck('enviar los de manana', async () => {
  const { json } = await adminBook({ date: caracas(Date.now() + 86400_000).slice(0, 10), timeSlot: '21:00', clientPhone: '0414 000 0080' });
  await db.collection('appointments').updateOne({ _id: oid(json.appointment.id) }, { $set: { createdAt: new Date(Date.now() - 3 * 86400_000) } });
  await db.collection('notifications').deleteMany({ appointmentId: oid(json.appointment.id) });
  const n = evo.calls.length; const r = await call('POST', '/api/admin/whatsapp/send-pending', { scope: 'tomorrow' });
  assert.ok(messages(n).find((x) => x.body.number === '584140000080'), JSON.stringify(r.json));
});
await ck('webhook: guarda la respuesta y rechaza un token falso', async () => {
  await sleep(1500);
  const path = new URL(evo.webhook).pathname;
  const { json } = await call('POST', path, { event: 'messages.upsert', data: { key: { id: 'in-1', remoteJid: '584140000041@s.whatsapp.net', fromMe: false }, message: { conversation: 'Sí voy' }, messageTimestamp: Math.floor(Date.now() / 1000) + 2 } }, { anon: true });
  assert.equal(json.stored, 1); await call('POST', '/api/webhooks/whatsapp/falso', { event: 'x' }, { anon: true, status: 404 });
});
await ck('agenda de las 6: sale una sola vez', async () => {
  const n = evo.calls.length; await cron('0,10,20,30 10 * * *'); await cron('0,10,20,30 10 * * *');
  const m = messages(n); assert.equal(m.length, 1, JSON.stringify(m.map((x) => x.body.number))); assert.equal(m[0].body.number, '584140000099'); assert.ok(m[0].body.text.includes('Agenda de hoy'));
});
await ck('citas: marcar «ya confirmo»', async () => { const { json } = await call('PATCH', `/api/admin/appointments/${S.c.id}/reconfirmation`, { status: 'confirmed' }); assert.equal(json.reconfirmation.status, 'confirmed'); });
await ck('vigilancia cada 5 min: caido pide reconectar', async () => { evo.state = 'close'; const n = evo.calls.length; await cron('*/5 * * * *'); assert.ok(evo.calls.slice(n).some((c) => c.url.includes('/instance/connect/'))); evo.state = 'open'; await cron('*/5 * * * *'); });
await ck('whatsapp: conectar (QR) y desconectar', async () => { evo.state = 'close'; const { json } = await call('POST', '/api/admin/whatsapp/connect'); assert.ok(json.qr && json.pairingCode); evo.state = 'open'; assert.equal((await call('POST', '/api/admin/whatsapp/logout')).json.state, 'close'); evo.state = 'open'; });
await ck('whatsapp: reintentar uno fallido', async () => {
  const row = await db.collection('notifications').findOne({ kind: 'confirmation', phone: '584140000070' });
  await db.collection('notifications').updateOne({ _id: row._id }, { $set: { status: 'failed', attempts: 1 } });
  const n = evo.calls.length; await call('POST', `/api/admin/whatsapp/messages/${row._id}/retry`); assert.equal(messages(n).length, 1);
});
await ck('tareas: sin la clave responden 401', async () => { for (const p of ['whatsapp', 'whatsapp-health', 'agenda']) await call('GET', `/api/cron/${p}`, null, { anon: true, status: 401 }); });

// ---- real Chrome
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ channel: 'chrome' });
for (const [label, viewport] of [['telefono 390', { width: 390, height: 844 }], ['pantalla 1280', { width: 1280, height: 900 }]]) {
  const context = await browser.newContext({ viewport, timezoneId: 'America/Caracas', locale: 'es-VE' });
  const page = await context.newPage(); const problems = [];
  page.on('pageerror', (e) => problems.push(`error ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`consola ${m.text()} ${m.location().url}`));
  page.on('response', (r) => r.status() >= 500 && problems.push(`${r.status()} ${r.url()}`));
  await ck(`navegador ${label}: reservar de punta a punta`, async () => {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('#step-service-title').scrollIntoViewIfNeeded();
    await page.getByRole('radio').first().click();
    const slot = page.locator('button[aria-pressed="false"]').filter({ hasText: /\d:\d\d/ }).last(); await slot.click({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.locator('input[name=clientName]').fill('Eva Inventada'); await page.locator('input[name=clientPhone]').fill(viewport.width < 500 ? '04140000090' : '04140000091');
    await page.getByRole('button', { name: 'Confirmar cita' }).click();
    await page.getByText('Tu cita está confirmada').first().waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Guardar en galería' }).waitFor({ timeout: 20_000 });
    assert.deepEqual(problems, []);
  });
  await ck(`navegador ${label}: entrar y abrir las 8 secciones del panel`, async () => {
    problems.length = 0;
    await page.goto(`${BASE}/admin/citas`); await page.locator('input[autocomplete=username]').fill('prueba'); await page.locator('input[autocomplete=current-password]').fill(PASS);
    await page.getByRole('button', { name: 'Entrar al panel' }).click(); await page.locator('input[autocomplete=username]').waitFor({ state: 'detached', timeout: 20_000 });
    problems.length = 0; const seen = []; const wides = [];
    for (const p of ['citas', 'calendario', 'escanear', 'clientes', 'configuracion', 'cuentas', 'whatsapp', 'analisis']) {
      await page.goto(`${BASE}/admin/${p}`, { waitUntil: 'networkidle' });
      const text = await page.locator('main').innerText(); assert.ok(text.length > 40, `${p} vacia`); assert.ok(!/algo salió mal/i.test(text), `${p}: algo salió mal`);
      const wide = await page.evaluate(() => {
        window.scrollTo(500, 0); const moved = window.scrollX; window.scrollTo(0, 0);
        const w = document.documentElement.clientWidth;
        const out = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1; }).slice(0, 6).map((e) => `${e.tagName}.${String(e.className?.baseVal ?? e.className).slice(0, 90)} right=${Math.round(e.getBoundingClientRect().right)} "${(e.textContent || '').slice(0, 40)}"`);
        return { moved, out };
      });
      if (wide.moved) wides.push(`${p}: se corre ${wide.moved}px\n        ${wide.out.join('\n        ')}`); seen.push(p);
    }
    assert.deepEqual(problems, []); if (wides.length) console.log(`ANCHO ${wides.join('\n      ')}`); return seen.join(', ');
  });
  await context.close();
}
await browser.close();
await ck('base: ninguna cita encimada', async () => {
  const r = await db.collection('appointments').aggregate([{ $match: { holdsSlot: true } }, { $unwind: '$occupiedTicks' }, { $group: { _id: { d: '$date', t: '$occupiedTicks' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray(); assert.equal(r.length, 0);
});
console.log(bad ? `\n${bad} FALLAS` : '\nTODO BIEN');
process.exit(bad ? 1 : 0);
