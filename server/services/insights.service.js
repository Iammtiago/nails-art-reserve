// «Análisis con IA»: sends ONLY aggregated figures of the Análisis page to Google Gemini
// (free tier) and returns a short structured analysis in Spanish. Plain fetch, no SDK.
//
// Privacy: the payload is built field by field from the aggregated stats (buildInsightPayload).
// Names, phones, booking codes and appointment ids never leave the server.

import { z } from 'zod';
import { DAY_NAMES } from '../../shared/constants.js';
import { env } from '../config/env.js';
import { currentInstant } from '../lib/clock.js';
import { AppError } from '../lib/errors.js';
import { Insight } from '../models/index.js';
import { getAnalytics } from './analytics.service.js';
import { hit, tooMany } from './rate-limit.service.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

// Interactions API (the current Gemini REST API; generateContent is the legacy one).
export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_API_REVISION = '2026-05-20';
// Fastest Flash model with a free tier; on the free tier Google does not use its prompts to
// improve its products. GEMINI_MODEL can point to another model without a code change.
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
// Longest wait for Gemini. The real wait is also capped by the request's own budget below.
export const GEMINI_TIMEOUT_MS = 10_000;
// The Vercel Function stops at maxDuration 15 s (vercel.json), counted from the request's arrival
// (database connection and aggregation included). The whole request must end before this...
export const AI_REQUEST_BUDGET_MS = 13_000;
// ...leaving this much after Gemini answers to save the analysis and reply.
const AI_SAVE_RESERVE_MS = 1_000;
// With less time than this left, Gemini is not even called (it could not finish).
const AI_MIN_WAIT_MS = 2_000;

export const INSIGHT_CACHE_MS = 6 * 60 * 60 * 1000;
export const INSIGHT_LIMIT_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

const RANGE_LABELS = { '30d': 'últimos 30 días', '90d': 'últimos 90 días', '365d': 'últimos 12 meses' };

export function geminiConfig() {
  const { apiKey, model } = env().gemini;
  return { apiKey, model: model || DEFAULT_GEMINI_MODEL };
}

const notConfigured = () =>
  new AppError(
    503,
    'El análisis con IA no está activado. Pide a quien administra el sistema que agregue GEMINI_API_KEY en Vercel (Settings → Environment Variables) y vuelva a desplegar.',
    { code: 'AI_NOT_CONFIGURED' },
  );

const aiError = (status, code, message) => new AppError(status, message, { code });

const AI_MESSAGES = {
  quota: 'Se agotó por ahora la cuota gratuita de Gemini. Espera unos minutos (si es el límite del día, hasta mañana) y vuelve a intentar. Tus estadísticas siguen disponibles.',
  timeout: 'La IA tardó demasiado en responder. Intenta de nuevo en un momento.',
  unavailable: 'El servicio de IA no respondió bien. Intenta de nuevo en unos minutos.',
  key: 'Google rechazó la clave de Gemini. Revisa GEMINI_API_KEY en Vercel.',
  model: 'Google no reconoce el modelo de IA configurado. Revisa GEMINI_MODEL en Vercel (o bórrala para usar el modelo por defecto).',
  noData: 'Todavía no hay citas en este periodo: no hay números que analizar.',
  badOutput: 'La IA no devolvió un análisis válido esta vez. Intenta «Regenerar» en un momento.',
};

// ---------- what Gemini receives ----------

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj?.[k] ?? null]));

/**
 * Aggregated numbers only, copied field by field (a whitelist): nothing about a person can slip
 * in even if the stats object grows later.
 */
export function buildInsightPayload(stats, settings) {
  return {
    periodo: RANGE_LABELS[stats.range] || stats.range,
    desde: stats.period.from,
    hasta: stats.period.to,
    dias: stats.days,
    hoy: stats.now?.date ?? null,
    horario: (settings.workingHours || [])
      .slice()
      .sort((a, b) => ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7))
      .map((d) => ({
        dia: DAY_NAMES[d.dayOfWeek],
        abierto: Boolean(d.isOpen),
        ...(d.isOpen ? { abre: d.openTime, cierra: d.closeTime, descanso: d.breakStart && d.breakEnd ? `${d.breakStart}-${d.breakEnd}` : null } : {}),
      })),
    serviciosActivos: (settings.services || []).filter((s) => s.isActive !== false).map((s) => ({ nombre: s.name, minutos: s.durationMinutes })),
    totales: pick(stats.totals, ['appointments', 'completed', 'noShow', 'cancelled', 'pending', 'attendanceRate', 'cancellationRate', 'noShowRate']),
    periodoAnterior: pick(stats.previous, ['appointments', 'completed', 'noShow', 'cancelled', 'attendanceRate', 'cancellationRate']),
    tendencia: pick(stats.trend, ['appointments', 'completed', 'cancelled', 'attendanceRate', 'cancellationRate']),
    porServicio: (stats.byService || []).map((s) => ({ servicio: s.name, ...pick(s, ['count', 'minutes', 'completed', 'noShow', 'cancelled', 'share']) })),
    porDiaDeLaSemana: (stats.byWeekday || []).map((d) => ({ dia: d.label, abierto: d.isOpen, citas: d.count, minutos: d.minutes })),
    porHoraDeInicio: (stats.byHour || []).map((h) => ({ hora: `${String(h.hour).padStart(2, '0')}:00`, citas: h.count })),
    diasMasLlenos: (stats.busiestDays || []).map((d) => ({ fecha: d.date, dia: DAY_NAMES[d.dayOfWeek], citas: d.count, minutos: d.minutes })),
    clientas: pick(stats.clients, ['total', 'new', 'returning', 'newShare']),
    anticipacion: pick(stats.leadTime, ['averageDays', 'sameDay', 'oneToTwoDays', 'threeToSevenDays', 'moreThanWeek']),
    reagendadas: pick(stats.reschedules, ['appointments', 'moves', 'lastByClient', 'lastBySalon', 'rate']),
    origen: pick(stats.sources, ['online', 'admin', 'onlineShare']),
    ocupacion: pick(stats.occupancy, ['bookedMinutes', 'capacityMinutes', 'blockedMinutes', 'rate']),
    citasPorDelante: stats.upcoming?.appointments ?? 0,
  };
}

const SYSTEM_INSTRUCTION = [
  'Eres una asesora de negocio para un salón de uñas pequeño en Venezuela (manicura, pedicura y técnicas de uñas).',
  'Recibes solo cifras agregadas de su agenda de citas. Escribe en español claro, cálido y directo, sin tecnicismos ni anglicismos, tuteando a la dueña.',
  'Basa cada afirmación en los números recibidos; no inventes datos ni porcentajes que no se puedan calcular con ellos.',
  'Definiciones: completed = la clienta asistió; noShow = cita pasada que nunca se marcó como asistida (inasistencia o asistencia sin marcar); pending = citas de hoy aún por atender; cancelled = cancelada.',
  'Las tasas (attendanceRate, cancellationRate, noShowRate, share, newShare, onlineShare, rate) son fracciones de 0 a 1: muéstralas como porcentaje.',
  'tendencia.appointments/completed/cancelled son cambios relativos frente al periodo anterior de igual duración (0.2 = +20 %); attendanceRate y cancellationRate en tendencia son diferencias en puntos (0.05 = 5 puntos). null significa que no hay con qué comparar.',
  'origen.online = reservas hechas por la clienta en la web; origen.admin = citas creadas por el salón desde el panel.',
  'anticipacion = días entre el día en que se reservó y el día de la cita.',
  'ocupacion = minutos reservados por clientas frente a los minutos abiertos del periodo; capacityMinutes ya descuenta blockedMinutes (horas que el salón apartó para sí).',
  'No recomiendes abrir ni promocionar días cerrados salvo que los datos lo justifiquen claramente. Si hay pocos datos (menos de 10 citas), dilo con honestidad y da recomendaciones prudentes.',
  'Recomendaciones concretas y accionables para el salón: por ejemplo promociones para días u horas flojas, recordatorios o seña para bajar inasistencias, qué servicios impulsar, cómo llenar huecos.',
].join('\n');

const itemSchemaJson = (withPriority) => ({
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Título breve (máximo 8 palabras).' },
    detail: { type: 'string', description: 'Una o dos frases con el dato que lo respalda.' },
    ...(withPriority ? { priority: { type: 'string', enum: ['alta', 'media', 'baja'], description: 'Prioridad para el salón.' } } : {}),
  },
  required: withPriority ? ['title', 'detail', 'priority'] : ['title', 'detail'],
});

/** JSON Schema Gemini must follow (structured output). */
export const INSIGHT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Resumen del periodo en 2 a 4 frases.' },
    findings: { type: 'array', minItems: 3, maxItems: 5, description: 'Hallazgos (3 a 5).', items: itemSchemaJson(false) },
    recommendations: { type: 'array', minItems: 3, maxItems: 5, description: 'Recomendaciones (3 a 5).', items: itemSchemaJson(true) },
    alerts: { type: 'array', maxItems: 3, description: 'Riesgos o alertas; vacío si no hay ninguno.', items: itemSchemaJson(false) },
  },
  required: ['summary', 'findings', 'recommendations', 'alerts'],
};

// ---------- what Gemini must answer (validated, never trusted) ----------

const text = (max) => z.string().trim().min(1).max(max);
const item = z.object({ title: text(160), detail: text(800) });
export const insightReplySchema = z.object({
  summary: text(1500),
  findings: z.array(item).min(1).max(8),
  recommendations: z.array(item.extend({ priority: z.enum(['alta', 'media', 'baja']).catch('media') })).min(1).max(8),
  alerts: z.array(item).max(6).optional().default([]),
});

/** Text of the last model_output step of an interaction ('' when there is none). */
export function outputText(interaction) {
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const output = steps.filter((s) => s?.type === 'model_output').at(-1);
  const parts = Array.isArray(output?.content) ? output.content : [];
  return parts
    .filter((p) => p?.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

/** Parses and validates the model's JSON; throws AI_BAD_OUTPUT when it does not fit. */
export function parseInsightReply(interaction) {
  if (interaction?.status && interaction.status !== 'completed') {
    throw aiError(502, 'AI_BAD_OUTPUT', AI_MESSAGES.badOutput);
  }
  const raw = outputText(interaction)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw aiError(502, 'AI_BAD_OUTPUT', AI_MESSAGES.badOutput);
  }
  const result = insightReplySchema.safeParse(data);
  if (!result.success) throw aiError(502, 'AI_BAD_OUTPUT', AI_MESSAGES.badOutput);
  const reply = result.data;
  return {
    summary: reply.summary,
    findings: reply.findings.slice(0, 5),
    recommendations: reply.recommendations.slice(0, 5),
    alerts: reply.alerts.slice(0, 3),
  };
}

/**
 * One call to Gemini. Aborted after `timeoutMs`. Maps Google's errors to friendly AppErrors.
 * The API key travels only in the x-goog-api-key header and is never logged.
 */
export async function requestGemini({ apiKey, model, payload, timeoutMs = GEMINI_TIMEOUT_MS }) {
  const body = {
    model,
    system_instruction: SYSTEM_INSTRUCTION,
    input: `Analiza estas cifras agregadas de la agenda del salón y responde solo con el JSON pedido.\n\n${JSON.stringify(payload)}`,
    response_format: { type: 'text', mime_type: 'application/json', schema: INSIGHT_RESPONSE_SCHEMA },
    generation_config: { thinking_level: 'low' },
    // Nothing to resume later: do not keep the request on Google's side.
    store: false,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let raw = '';
  try {
    response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': GEMINI_API_REVISION },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    raw = await response.text();
  } catch (error) {
    if (controller.signal.aborted) throw aiError(504, 'AI_TIMEOUT', AI_MESSAGES.timeout);
    console.error('[ai] Gemini unreachable', error?.cause?.code || error?.name || 'network');
    throw aiError(502, 'AI_UNAVAILABLE', AI_MESSAGES.unavailable);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    console.error(`[ai] Gemini answered ${response.status}`);
    if (response.status === 429) throw aiError(429, 'AI_QUOTA', AI_MESSAGES.quota);
    if (response.status === 401 || response.status === 403 || (response.status === 400 && /api[ _-]?key/i.test(raw))) {
      throw aiError(502, 'AI_KEY_INVALID', AI_MESSAGES.key);
    }
    if (response.status === 404 && /model/i.test(raw)) throw aiError(502, 'AI_MODEL_INVALID', AI_MESSAGES.model);
    throw aiError(502, 'AI_UNAVAILABLE', AI_MESSAGES.unavailable);
  }

  let interaction;
  try {
    interaction = JSON.parse(raw);
  } catch {
    throw aiError(502, 'AI_BAD_OUTPUT', AI_MESSAGES.badOutput);
  }
  return parseInsightReply(interaction);
}

// ---------- cache and public entry points ----------

function serialize(doc, { cached }) {
  return {
    range: doc.range,
    period: { from: doc.periodFrom, to: doc.periodTo },
    model: doc.model,
    ...doc.analysis,
    generatedAt: doc.generatedAt,
    expiresAt: doc.expiresAt,
    cached,
  };
}

async function findFresh(range, periodTo) {
  const doc = await Insight.findOne({ range, periodTo, expiresAt: { $gt: currentInstant() } }).lean();
  return doc || null;
}

/** Last day of every period: today in the salon's time zone. */
async function periodEnd() {
  return businessNow(await getSettingsDoc()).date;
}

/** The saved analysis of a period (if still fresh) and whether the AI is configured. Spends no quota. */
export async function getSavedInsight({ range }) {
  const { apiKey } = geminiConfig();
  const doc = await findFresh(range, await periodEnd());
  return { configured: Boolean(apiKey), insight: doc ? serialize(doc, { cached: true }) : null };
}

/**
 * Returns the saved analysis when fresh (no quota spent), or asks Gemini. `refresh` skips the
 * saved one. Each call to Gemini counts toward INSIGHT_LIMIT_PER_HOUR per admin account.
 */
export async function generateInsight({ range, refresh = false, adminId, receivedAt = Date.now() }) {
  const { apiKey, model } = geminiConfig();
  if (!apiKey) throw notConfigured();

  // A saved analysis is answered before any aggregation runs.
  if (!refresh) {
    const doc = await findFresh(range, await periodEnd());
    if (doc) return serialize(doc, { cached: true });
  }

  const [stats, settings] = await Promise.all([getAnalytics({ range }), getSettingsDoc()]);
  // Nothing to analyse: do not spend the quota (nor the hourly limit) on an empty period.
  if (!stats.totals.appointments) throw aiError(422, 'AI_NO_DATA', AI_MESSAGES.noData);

  // Gemini only gets the time left in the request's budget, so the reply always arrives (as JSON)
  // before Vercel cuts the function at maxDuration.
  const timeLeft = () => receivedAt + AI_REQUEST_BUDGET_MS - AI_SAVE_RESERVE_MS - Date.now();
  if (timeLeft() < AI_MIN_WAIT_MS) throw aiError(504, 'AI_TIMEOUT', AI_MESSAGES.timeout);

  if (env().rateLimitsEnabled) {
    const { count, resetAt } = await hit(`ai-insights:${adminId}`, HOUR_MS);
    if (count > INSIGHT_LIMIT_PER_HOUR) {
      throw tooMany(`Llegaste al límite de ${INSIGHT_LIMIT_PER_HOUR} análisis por hora, para cuidar la cuota gratuita de la IA.`, resetAt);
    }
  }

  const analysis = await requestGemini({
    apiKey,
    model,
    payload: buildInsightPayload(stats, settings),
    timeoutMs: Math.max(1, Math.min(GEMINI_TIMEOUT_MS, timeLeft())),
  });

  const generatedAt = currentInstant();
  const doc = await Insight.findOneAndUpdate(
    { range },
    {
      $set: {
        range,
        periodFrom: stats.period.from,
        periodTo: stats.period.to,
        model,
        analysis,
        generatedAt,
        expiresAt: new Date(generatedAt.getTime() + INSIGHT_CACHE_MS),
        savedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', lean: true },
  );
  return serialize(doc, { cached: false });
}
