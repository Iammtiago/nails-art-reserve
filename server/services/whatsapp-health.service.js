// Is WhatsApp really up? The check that runs every 5 minutes (GET /api/cron/whatsapp-health).
// On Cloudflare the Worker runs it and sends the email itself (cloudflare/alert.js), from `ok`; the
// 503 and `alert` are for an outside scheduler, cron-job.org, which emailed about failed runs.
//
// The other jobs answer 200 while WhatsApp is unlinked (there is nothing for them to retry), so on
// their own nobody would notice a dropped session. This one answers 503 when WhatsApp is not
// «open», and cron-job.org emails after a few failures in a row. Each call also wakes Evolution on
// Render's free plan, and a session that merely dropped («close») is asked to connect again: with
// the session still saved in the database it comes back without a QR.
import { currentInstant } from '../lib/clock.js';
import { connectionState, reconnectInstance, whatsappConfigured } from '../lib/evolution.js';
import { Settings } from '../models/index.js';
import { getSettingsDoc, notificationPrefs } from './settings.service.js';

// The whole check stays under the 15 s function limit: 5 s + 4 s + 2.5 s (inside reconnectInstance).
const CHECK_TIMEOUT_MS = 5_000;
const RECONNECT_TIMEOUT_MS = 4_000;
// A phone that was really unlinked needs the QR scanned in the panel: asking Evolution again and
// again would only make new QR codes. At most one try every 30 minutes.
const RECONNECT_EVERY_MS = 30 * 60 * 1000;
// The first hour of an outage answers 503 (the email goes out after 3 failures). After that it
// answers 200 with `alert: false`: cron-job.org turns off a job that keeps failing, and a turned-off
// check would miss the next outage. The body still says WhatsApp is down.
const ALERT_FOR_MS = 60 * 60 * 1000;

/** One reconnection try when the last one is old enough (claimed atomically: two runs never both try). */
async function reconnectOnce(instant) {
  const claim = await Settings.updateOne(
    {
      key: 'main',
      $or: [{ whatsappReconnectAt: null }, { whatsappReconnectAt: { $lt: new Date(instant.getTime() - RECONNECT_EVERY_MS) } }],
    },
    { $set: { whatsappReconnectAt: instant } },
  );
  if (!claim.modifiedCount) return 'waiting';
  try {
    const state = await reconnectInstance({ timeoutMs: RECONNECT_TIMEOUT_MS });
    return state === 'open' ? 'reconnected' : 'tried';
  } catch (error) {
    console.error('[whatsapp-health] reconnect failed', error?.message);
    return 'failed';
  }
}

/**
 * @returns {Promise<{ ok: boolean, alert?: boolean, connection?: string, reconnect?: string, downSince?: string, skipped?: string }>}
 *   ok is true only with WhatsApp «open» (or when WhatsApp is off on purpose); alert says whether
 *   the run should fail (503) so the scheduler emails.
 */
export async function checkWhatsAppHealth() {
  if (!whatsappConfigured()) return { ok: true, skipped: 'not_configured' };
  const settings = await getSettingsDoc();
  if (!notificationPrefs(settings).whatsappEnabled) return { ok: true, skipped: 'disabled' };

  let connection;
  try {
    connection = await connectionState({ timeoutMs: CHECK_TIMEOUT_MS });
  } catch (error) {
    // Usually Render waking up: this call woke it, the next check finds it awake.
    connection = 'unreachable';
    console.error('[whatsapp-health] connection check failed', error?.message);
  }
  const instant = currentInstant();
  const result = { ok: connection === 'open', connection };
  // Never on 'connecting': Karen may be scanning a QR in the panel, and a new one would void it.
  if (connection === 'close') {
    result.reconnect = await reconnectOnce(instant);
    if (result.reconnect === 'reconnected') Object.assign(result, { ok: true, connection: 'open' });
  }

  if (result.ok) {
    if (settings.whatsappDownSince) await Settings.updateOne({ key: 'main' }, { $set: { whatsappDownSince: null } });
    return result;
  }
  let since = settings.whatsappDownSince ? new Date(settings.whatsappDownSince) : null;
  if (!since) {
    since = instant;
    await Settings.updateOne({ key: 'main', whatsappDownSince: null }, { $set: { whatsappDownSince: instant } });
  }
  result.downSince = since.toISOString();
  result.alert = instant.getTime() - since.getTime() < ALERT_FOR_MS;
  return result;
}
