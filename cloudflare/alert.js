// The email that says «the salon's WhatsApp is down», which cron-job.org used to send. The health
// job (every 5 minutes) hands its result to watchWhatsApp, which decides whether an email is due.
// Guide: docs/DESPLIEGUE-CLOUDFLARE.md
//
// What was already told is kept in the storage of the API object and not in MongoDB: the database
// being down is one of the things to tell. Plain functions, so the tests run without Workers.

/** Its domain has to be onboarded in Cloudflare Email Service; wrangler.jsonc allows no other sender. */
export const ALERT_FROM = 'avisos@nails-art.arcus-systems.dev';
/** Three failed checks in a row, about 10 minutes: Evolution waking up or restarting is not an outage. */
export const FAILURES_TO_ALERT = 3;
/** While it stays down, one more email a day: a single one is easy to miss. */
export const REMIND_EVERY_MS = 24 * 60 * 60 * 1000;

const OUTAGE = 'whatsapp-outage';
const ACTIVE_FOR = 'alert-active-for';

/**
 * What the answer of /api/cron/whatsapp-health means.
 * @returns {{ status: 'up'|'down'|'off', connection: string }} off: WhatsApp is turned off on purpose
 */
export function readCheck(httpStatus, text) {
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not our JSON: the API itself failed.
  }
  if (httpStatus === 200 && body?.skipped) return { status: 'off', connection: '' };
  if (httpStatus === 200 && body?.ok === true) return { status: 'up', connection: 'open' };
  return { status: 'down', connection: String(body?.connection || 'error') };
}

/**
 * Pure: the outage as it was, plus one check, gives the outage as it is now and the email due, if any.
 * An outage is { since, failures, alertedAt }, times in ms; null while WhatsApp is up.
 */
export function nextOutage(outage, check, now) {
  if (check.status === 'off') return { outage: null, mail: null };
  // Good news only when the bad news went out.
  if (check.status === 'up') return { outage: null, mail: outage?.alertedAt ? 'up' : null };
  const failures = (outage?.failures || 0) + 1;
  const alertedAt = outage?.alertedAt || null;
  const due = alertedAt ? now - alertedAt >= REMIND_EVERY_MS : failures >= FAILURES_TO_ALERT;
  return { outage: { since: outage?.since || now, failures, alertedAt: due ? now : alertedAt }, mail: due ? 'down' : null };
}

const caracas = new Intl.DateTimeFormat('es-VE', {
  timeZone: 'America/Caracas',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const when = (ms) => caracas.format(new Date(ms));

function whatToDo(connection, panel) {
  if (connection === 'error') return `Puede estar fallando la base de datos. Mira los registros del Worker nails-art en Cloudflare y prueba si abre ${panel}`;
  if (connection === 'unreachable') return `El servidor de WhatsApp (Evolution, en Render) no responde. Revisa que esté encendido en Render y después abre ${panel}`;
  return `Abre ${panel} y toca Conectar WhatsApp. Si sale un código QR, escanéalo con el teléfono del salón.`;
}

/** Subject and text of each email. No names, phone numbers or keys: only the state of the connection. */
export function composeMail(kind, { since, connection, now, appUrl }) {
  const panel = `${appUrl}/admin/whatsapp`;
  if (kind === 'active') {
    return {
      subject: 'Nails Art: aviso de WhatsApp activado',
      text: 'Desde ahora te llega un correo a esta dirección si el WhatsApp del salón pasa unos 10 minutos caído, y otro cuando vuelva.\n\nEste mensaje sale una sola vez, para comprobar que los avisos llegan.',
    };
  }
  if (kind === 'up') {
    return {
      subject: 'Nails Art: volvió el WhatsApp del salón',
      text: `El WhatsApp del salón está conectado otra vez.\n\nSe cayó: ${when(since)}\nVolvió: ${when(now)}\n\nRevisa en ${panel} si algún mensaje de ese rato no salió.`,
    };
  }
  const [subject, state] =
    connection === 'error'
      ? ['Nails Art: no se puede revisar el WhatsApp del salón', 'La página no puede revisar el WhatsApp del salón. Puede']
      : ['Nails Art: se cayó el WhatsApp del salón', 'El WhatsApp del salón no está conectado. Mientras siga así, puede'];
  return {
    subject,
    text: `${state} que a las clientas no les lleguen confirmaciones ni recordatorios.\n\nDesde: ${when(since)}\n\n${whatToDo(connection, panel)}\n\nTe escribo otra vez cuando vuelva, o mañana si sigue caído.`,
  };
}

/**
 * One check: sends the email that is due and remembers it. What was told is saved only after the
 * email was accepted, so one that failed is tried again on the next check.
 * @param {{ storage: { get: Function, put: Function, delete: Function }, mailer?: { send: Function }, to?: string,
 *   appUrl: string, check: { status: string, connection: string }, now: number }} input
 * @returns {Promise<{ sent: string[], failed?: string, missing?: string[] }>}
 */
export async function watchWhatsApp({ storage, mailer, to, appUrl, check, now }) {
  const address = String(to || '').trim();
  const missing = [mailer ? '' : 'ALERTS', address ? '' : 'ALERT_EMAIL_TO'].filter(Boolean);
  if (missing.length) return { sent: [], missing };

  const sent = [];
  const send = async (kind, since) => {
    await mailer.send({
      from: { email: ALERT_FROM, name: 'Avisos de Nails Art' },
      to: address,
      ...composeMail(kind, { since, connection: check.connection, now, appUrl }),
    });
    sent.push(kind);
  };

  const before = (await storage.get(OUTAGE)) || null;
  const { outage, mail } = nextOutage(before, check, now);
  try {
    // Once per address: the proof that the emails arrive, without unplugging WhatsApp to see it.
    if ((await storage.get(ACTIVE_FOR)) !== address) {
      await send('active');
      await storage.put(ACTIVE_FOR, address);
    }
    if (mail) await send(mail, outage?.since ?? before.since);
  } catch (error) {
    // The check still counts; the email stays due.
    if (outage) await storage.put(OUTAGE, { ...outage, alertedAt: before?.alertedAt || null });
    return { sent, failed: String(error?.code || error?.message || error).slice(0, 200) };
  }
  if (outage) await storage.put(OUTAGE, outage);
  else if (before) await storage.delete(OUTAGE);
  return { sent };
}
