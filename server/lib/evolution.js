// Minimal Evolution API v2 client (self-hosted WhatsApp API). Plain fetch, no SDK.
// Every call carries the global key in the «apikey» header; the key never appears in errors.

import { env } from '../config/env.js';
import { AppError } from './errors.js';

const DEFAULT_TIMEOUT_MS = 8000;

export class EvolutionError extends Error {
  /**
   * @param {string} message safe to log (no key)
   * @param {{ status?: number, code?: string, retryable?: boolean, ambiguous?: boolean }} [extra]
   * `ambiguous`: the request may have reached Evolution, so the message may or may not have gone out.
   */
  constructor(message, { status = 0, code = 'WHATSAPP_SEND_FAILED', retryable = true, ambiguous = false } = {}) {
    super(message);
    this.name = 'EvolutionError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.ambiguous = ambiguous;
  }
}

// Network failures that happen before the request leaves this server: nothing reached Evolution.
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_NONAME',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_INVALID_URL',
]);

function neverLeft(code) {
  return NOT_SENT_CODES.has(code) || /^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_|UNABLE_TO_|SELF_SIGNED_)/.test(code);
}

export function evolutionConfig() {
  return env().evolution;
}

export function whatsappConfigured() {
  const { url, apiKey } = evolutionConfig();
  return Boolean(url && apiKey);
}

function notConfigured() {
  return new AppError(503, 'WhatsApp todavía no está conectado al servidor (faltan EVOLUTION_API_URL y EVOLUTION_API_KEY).', {
    code: 'WHATSAPP_NOT_CONFIGURED',
  });
}

/** Evolution answers errors as { response: { message: [...] } }; flattens that to one line. */
function describe(body) {
  const message = body?.response?.message ?? body?.message ?? body?.error;
  const list = Array.isArray(message) ? message : [message];
  return list
    .map((m) => (typeof m === 'string' ? m : m && typeof m === 'object' ? JSON.stringify(m) : ''))
    .filter(Boolean)
    .join('; ')
    .slice(0, 300);
}

async function call(method, path, body, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const { url, apiKey } = evolutionConfig();
  if (!url || !apiKey) throw notConfigured();
  let response;
  try {
    response = await fetch(`${url}${path}`, {
      method,
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs))),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const code = error?.cause?.code || error?.code || '';
    // A write cut off by the timeout (or by an unknown network error) may still have reached
    // Evolution: we cannot tell whether the message went out.
    const ambiguous = method !== 'GET' && (timedOut || !neverLeft(code));
    throw new EvolutionError(timedOut ? 'Evolution API no respondió a tiempo.' : `No se pudo contactar Evolution API (${code || error?.name || 'red'}).`, {
      code: ambiguous ? 'WHATSAPP_TIMEOUT' : 'WHATSAPP_UNREACHABLE',
      ambiguous,
    });
  }
  const text = await response.text().catch(() => '');
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = describe(data) || text.slice(0, 200);
    throw new EvolutionError(`Evolution API ${response.status}${detail ? `: ${detail}` : ''}`, { status: response.status });
  }
  return data;
}

const instancePath = () => encodeURIComponent(evolutionConfig().instance);

/** True when Evolution says the number has no WhatsApp account ({ exists: false }). */
function isNoWhatsApp(error) {
  return error instanceof EvolutionError && error.status === 400 && /"exists"\s*:\s*false/.test(error.message);
}

/**
 * Sends a text message. `number` is digits with country code (584141234567).
 * A timeout throws an `ambiguous` EvolutionError (code WHATSAPP_TIMEOUT): it may have gone out.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ id: string|null }>}
 */
export async function sendText(number, text, { timeoutMs } = {}) {
  try {
    const data = await call('POST', `/message/sendText/${instancePath()}`, { number: String(number), text, linkPreview: false }, { timeoutMs });
    return { id: data?.key?.id || null };
  } catch (error) {
    if (isNoWhatsApp(error)) {
      throw new EvolutionError('Ese número no tiene WhatsApp.', { status: 400, code: 'NO_WHATSAPP', retryable: false });
    }
    throw error;
  }
}

/**
 * Sends an image with the message as its caption (one WhatsApp message, like sendText).
 * @param {string} number digits with country code
 * @param {{ base64: string, mimetype?: string, fileName?: string, caption?: string }} image base64 without the data: prefix
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ id: string|null }>}
 */
export async function sendImage(number, { base64, mimetype = 'image/png', fileName = 'imagen.png', caption = '' }, { timeoutMs } = {}) {
  try {
    const data = await call(
      'POST',
      `/message/sendMedia/${instancePath()}`,
      { number: String(number), mediatype: 'image', mimetype, caption, media: base64, fileName },
      { timeoutMs },
    );
    return { id: data?.key?.id || null };
  } catch (error) {
    if (isNoWhatsApp(error)) {
      throw new EvolutionError('Ese número no tiene WhatsApp.', { status: 400, code: 'NO_WHATSAPP', retryable: false });
    }
    throw error;
  }
}

/** 'open' | 'connecting' | 'close' | 'missing' (instance not created yet). */
export async function connectionState({ timeoutMs = 6000 } = {}) {
  try {
    const data = await call('GET', `/instance/connectionState/${instancePath()}`, undefined, { timeoutMs });
    return data?.instance?.state || data?.state || 'unknown';
  } catch (error) {
    if (error instanceof EvolutionError && error.status === 404) return 'missing';
    throw error;
  }
}

/** Number and profile name of the linked WhatsApp, when Evolution reports them. */
export async function instanceInfo({ timeoutMs = 6000 } = {}) {
  const name = evolutionConfig().instance;
  const data = await call('GET', `/instance/fetchInstances?instanceName=${encodeURIComponent(name)}`, undefined, { timeoutMs });
  const list = Array.isArray(data) ? data : data ? [data] : [];
  const item = list.find((i) => (i?.name || i?.instance?.instanceName || i?.instanceName) === name) || list[0] || {};
  const owner = item.ownerJid || item.owner || item.instance?.owner || '';
  return {
    number: String(owner).split('@')[0].replace(/\D/g, '') || null,
    profileName: item.profileName || item.instance?.profileName || null,
  };
}

/**
 * Points the instance's webhook at `url` for incoming messages only (MESSAGES_UPSERT), without
 * media in base64 (the payload stays small).
 */
export async function setWebhook(url, { timeoutMs = 6000 } = {}) {
  await call(
    'POST',
    `/webhook/set/${instancePath()}`,
    { webhook: { enabled: true, url, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } },
    { timeoutMs },
  );
}

function qrFrom(data) {
  const src = data?.qrcode || data || {};
  let qr = src.base64 || null;
  if (qr && !qr.startsWith('data:')) qr = `data:image/png;base64,${qr}`;
  return { qr, pairingCode: src.pairingCode || null };
}

/**
 * Starts linking a phone: creates the instance the first time, then asks for a fresh QR.
 * @returns {Promise<{ state: string, qr: string|null, pairingCode: string|null }>}
 */
export async function connectInstance() {
  const state = await connectionState();
  if (state === 'open') return { state, qr: null, pairingCode: null };
  if (state === 'missing') {
    const created = await call('POST', '/instance/create', {
      instanceName: evolutionConfig().instance,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
    });
    const fromCreate = qrFrom(created);
    if (fromCreate.qr || fromCreate.pairingCode) return { state: 'connecting', ...fromCreate };
  }
  const data = await call('GET', `/instance/connect/${instancePath()}`);
  if (data?.instance?.state === 'open') return { state: 'open', qr: null, pairingCode: null };
  return { state: 'connecting', ...qrFrom(data) };
}

/**
 * Asks a dropped instance to connect again with the session Evolution keeps in its database: no QR
 * when the phone is still linked (a QR, ignored here, when it is not).
 * Evolution answers with the QR fields either way (it waits ~2 s inside), so the state is read again.
 * @returns {Promise<string>} the state after the try ('open' when it is back)
 */
export async function reconnectInstance({ timeoutMs = 6000 } = {}) {
  await call('GET', `/instance/connect/${instancePath()}`, undefined, { timeoutMs });
  return connectionState({ timeoutMs: 2500 });
}

export async function logoutInstance() {
  await call('DELETE', `/instance/logout/${instancePath()}`);
  return { state: 'close' };
}
