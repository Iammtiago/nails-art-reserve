// zod schemas shared by the API (authoritative) and the UI (early feedback).

import { z } from 'zod';
import {
  BOOKING_CODE_REGEX,
  LIMITS,
  SERVICE_DURATION_OPTIONS,
  SLOT_DURATION_OPTIONS,
  TICK_MINUTES,
} from './constants.js';
import { GOLD_CODE_REGEX, LOYALTY_LIMITS, cleanGoldCode } from './loyalty.js';
import { normalizePhone } from './phone.js';
import { RAFFLE_ENTRY_MODES, RAFFLE_LIMITS } from './raffle.js';
import { REMINDER_MINUTES_OPTIONS, REMINDER_MODES, REMINDER_TIME_OPTIONS, TEMPLATE_MAX_CHARS } from './whatsapp-messages.js';
import { diffDays, isValidDate, isValidTime, toMinutes } from './time.js';

// ---------- primitives ----------

export const dateString = z.string({ error: 'Indica una fecha.' }).refine(isValidDate, 'Fecha inválida (AAAA-MM-DD).');

export const timeString = z.string({ error: 'Indica una hora.' }).refine(isValidTime, 'Hora inválida (HH:mm).');

const onTick = (t) => toMinutes(t) % TICK_MINUTES === 0;
const tickTime = timeString.refine(onTick, `La hora debe ir en tramos de ${TICK_MINUTES} minutos.`);
const optionalTickTime = z.union([z.literal(''), tickTime]);

export const slug = z
  .string({ error: 'Indica el servicio.' })
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Identificador inválido.')
  .max(40, 'Identificador demasiado largo.');

export const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color en formato #RRGGBB.')
  .transform((v) => v.toUpperCase());

export const phoneField = z
  .string({ error: 'Escribe tu número de teléfono.' })
  .trim()
  .min(1, 'Escribe tu número de teléfono.')
  .max(25, 'El teléfono es demasiado largo.')
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Revisa el número: por ejemplo 0414 123 4567 o +57 300 123 4567.' });
      return z.NEVER;
    }
    return normalized;
  });

export const clientNameField = z
  .string({ error: 'Escribe tu nombre completo.' })
  // A dot between two letters gets a space after it («Ma.José» -> «Ma. José», «J.R.» -> «J. R.»),
  // so names typed that way stay valid and «pago.com» can never be a link. «M.ª» stays as it is.
  .transform((v) =>
    v
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .replace(/(?<=[\p{L}\p{M}])\.(?=[\p{L}\p{M}])(?![ªº])/gu, '. ')
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(LIMITS.clientNameMin, 'Escribe tu nombre completo.')
      .max(LIMITS.clientNameMax, 'El nombre es demasiado largo.')
      // A dot only closes an initial («Ma. José», «J.», «M.ª»).
      .regex(/^[\p{L}\p{M}](?:[\p{L}\p{M}' -]|(?<=[\p{L}\p{M}])\.(?= |$|[ªº]))*$/u, 'Usa solo letras en el nombre.'),
  );

export const bookingCodeField = z
  .string({ error: 'Escribe el código.' })
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(BOOKING_CODE_REGEX, 'El código tiene 6 caracteres (letras y números).'));

const objectIdString = z.string().regex(/^[a-f0-9]{24}$/i, 'Identificador inválido.');

const pageParam = z.coerce.number().int().min(1).max(10_000).default(1);
const limitParam = z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(20);
const searchParam = z.string().trim().max(60, 'Búsqueda demasiado larga.').default('');

// ---------- public booking ----------

// `exclude`: the appointment being rescheduled, so its own time shows as free.
export const availabilityQuerySchema = z.object({
  date: dateString,
  service: slug,
  exclude: objectIdString.optional(),
});

export const daysQuerySchema = z.object({
  service: slug,
  exclude: objectIdString.optional(),
});

export const createAppointmentSchema = z.strictObject({
  serviceKey: slug,
  date: dateString,
  timeSlot: timeString,
  clientName: clientNameField,
  clientPhone: phoneField,
  // Honeypot: real people never see or fill this field.
  website: z.string().max(0, 'Solicitud no válida.').optional().default(''),
});

export const phoneParamSchema = z.object({ phone: phoneField });

export const cancelByClientSchema = z.strictObject({ phone: phoneField });

/** The client moves her own appointment: the phone must match, the new slot follows portal rules. */
export const rescheduleByClientSchema = z.strictObject({
  phone: phoneField,
  date: dateString,
  timeSlot: timeString,
});

export const idParamSchema = z.object({ id: objectIdString });

export const verifySchema = z.strictObject({
  code: bookingCodeField,
  markAttended: z.boolean().optional().default(false),
});

// ---------- admin auth ----------

export const usernameField = z
  .string({ error: 'Escribe el usuario.' })
  .trim()
  .toLowerCase()
  .min(3, 'El usuario necesita al menos 3 caracteres.')
  .max(40, 'El usuario es demasiado largo.')
  .regex(/^[a-z0-9._-]+$/, 'Usa letras sin acentos, números, punto, guion o guion bajo.');

export const passwordField = z
  .string({ error: 'Escribe la contraseña.' })
  .min(6, 'La contraseña necesita al menos 6 caracteres.')
  .max(128, 'La contraseña es demasiado larga.');

export const loginSchema = z.strictObject({
  username: usernameField,
  password: z.string({ error: 'Escribe la contraseña.' }).min(1, 'Escribe la contraseña.').max(128),
});

/** Key of the hidden superadmin mode (checked on the server only). */
export const superKeySchema = z.strictObject({
  key: z.string({ error: 'Escribe la clave.' }).trim().min(1, 'Escribe la clave.').max(32),
});

const passwordsMatch = [
  (v) => v.password === v.passwordConfirm,
  { message: 'Las contraseñas no coinciden.', path: ['passwordConfirm'] },
];

/** New panel account: used by the one-time setup and by Cuentas. */
export const accountSchema = z
  .strictObject({
    username: usernameField,
    password: passwordField,
    passwordConfirm: z.string().max(128),
  })
  .refine(...passwordsMatch);


/** currentPassword is required (and checked in the service) only when changing your own password. */
export const changePasswordSchema = z
  .strictObject({
    currentPassword: z.string().max(128).optional().default(''),
    password: passwordField,
    passwordConfirm: z.string().max(128),
  })
  .refine(...passwordsMatch);

// ---------- admin lists ----------

export const ADMIN_VIEWS = ['all', 'today', 'completed', 'cancelled', 'upcoming'];

// «Todas» by default (Tiago, 2026-11-27): a date or a name always finds its appointment.
export const adminAppointmentsQuerySchema = z.object({
  view: z.enum(ADMIN_VIEWS).default('all'),
  date: z.union([z.literal(''), dateString]).optional().default(''),
  q: searchParam,
  page: pageParam,
  limit: limitParam,
});

/** Editing a client from the panel: her name and phone. */
export const clientUpdateSchema = z.strictObject({
  name: clientNameField,
  phone: phoneField,
});

export const adminClientsQuerySchema = z.object({
  q: searchParam,
  page: pageParam,
  limit: limitParam,
});

export const calendarQuerySchema = z
  .object({ from: dateString, to: dateString })
  .refine((v) => diffDays(v.from, v.to) >= 0, { message: 'El rango está invertido.', path: ['to'] })
  .refine((v) => diffDays(v.from, v.to) <= LIMITS.calendarRangeMaxDays, {
    message: `El rango máximo es de ${LIMITS.calendarRangeMaxDays} días.`,
    path: ['to'],
  });

export const blockDateSchema = z.strictObject({
  date: dateString,
  reason: z.string().trim().max(LIMITS.blockReasonMax, 'Motivo demasiado largo.').optional().default(''),
});

export const dateParamSchema = z.object({ date: dateString });

/** Appointment created from the panel: any start on a 15-minute tick, even outside opening hours. */
export const adminAppointmentSchema = z.strictObject({
  serviceKey: slug,
  date: dateString,
  timeSlot: tickTime,
  clientName: clientNameField,
  clientPhone: phoneField,
});

/** Moving an appointment from the panel: any free start on a 15-minute tick, not in the past. */
export const adminRescheduleSchema = z.strictObject({
  date: dateString,
  timeSlot: tickTime,
});

/** Time the salon keeps for itself on one day (lunch, a personal errand, a private client…). */
export const timeBlockSchema = z
  .strictObject({
    date: dateString,
    start: tickTime,
    end: tickTime,
    reason: z.string().trim().max(LIMITS.blockReasonMax, 'Motivo demasiado largo.').optional().default(''),
  })
  .refine((v) => toMinutes(v.end) > toMinutes(v.start), { message: 'La hora final debe ser después de la inicial.', path: ['end'] });

// ---------- analytics (Análisis) ----------

/** Periods of the Análisis page: last 30 days, 90 days or 12 months (365 days) up to today. */
export const ANALYTICS_RANGES = Object.freeze({ '30d': 30, '90d': 90, '365d': 365 });
export const ANALYTICS_RANGE_KEYS = Object.freeze(Object.keys(ANALYTICS_RANGES));

const analyticsRange = z.enum(ANALYTICS_RANGE_KEYS, { error: 'Elige un periodo: 30 días, 90 días o 12 meses.' });

export const analyticsQuerySchema = z.object({
  range: analyticsRange.default('30d'),
});

/** `refresh: true` («Regenerar») skips the saved analysis and asks the AI again. */
export const insightsRequestSchema = z.strictObject({
  range: analyticsRange,
  refresh: z.boolean().optional().default(false),
});

// ---------- settings ----------

export const workingDaySchema = z
  .strictObject({
    dayOfWeek: z.number().int().min(0).max(6),
    isOpen: z.boolean(),
    openTime: tickTime,
    closeTime: tickTime,
    breakStart: optionalTickTime.default(''),
    breakEnd: optionalTickTime.default(''),
    slotDurationMinutes: z
      .number()
      .int()
      .refine((v) => SLOT_DURATION_OPTIONS.includes(v), 'Bloque no permitido.'),
  })
  .superRefine((day, ctx) => {
    if (!day.isOpen) return;
    const open = toMinutes(day.openTime);
    const close = toMinutes(day.closeTime);
    if (close <= open) {
      ctx.addIssue({ code: 'custom', path: ['closeTime'], message: 'El cierre debe ser después de la apertura.' });
      return;
    }
    const hasStart = Boolean(day.breakStart);
    const hasEnd = Boolean(day.breakEnd);
    if (hasStart !== hasEnd) {
      ctx.addIssue({ code: 'custom', path: ['breakEnd'], message: 'Indica inicio y fin de la pausa, o deja ambos vacíos.' });
      return;
    }
    if (hasStart) {
      const bs = toMinutes(day.breakStart);
      const be = toMinutes(day.breakEnd);
      if (be <= bs) ctx.addIssue({ code: 'custom', path: ['breakEnd'], message: 'La pausa debe terminar después de empezar.' });
      if (bs <= open || be >= close)
        ctx.addIssue({ code: 'custom', path: ['breakStart'], message: 'La pausa debe quedar dentro del horario.' });
    }
  });

export const serviceSchema = z.strictObject({
  key: slug,
  name: z
    .string({ error: 'Escribe el nombre del servicio.' })
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(2, 'Nombre demasiado corto.').max(LIMITS.serviceNameMax, 'Nombre demasiado largo.')),
  durationMinutes: z
    .number()
    .int()
    .refine((v) => SERVICE_DURATION_OPTIONS.includes(v), 'Duración no permitida.'),
  isActive: z.boolean(),
});

export const servicesSchema = z
  .array(serviceSchema)
  .min(1, 'Debe haber al menos un servicio.')
  .max(LIMITS.servicesMax, `Máximo ${LIMITS.servicesMax} servicios.`)
  .superRefine((list, ctx) => {
    const seen = new Set();
    list.forEach((s, i) => {
      if (seen.has(s.key)) ctx.addIssue({ code: 'custom', path: [i, 'key'], message: 'Servicio repetido.' });
      seen.add(s.key);
    });
    if (!list.some((s) => s.isActive))
      ctx.addIssue({ code: 'custom', path: [], message: 'Deja al menos un servicio activo.' });
  });

export const workingHoursSchema = z
  .array(workingDaySchema)
  .length(7, 'Faltan días en el horario.')
  .superRefine((list, ctx) => {
    const days = new Set(list.map((d) => d.dayOfWeek));
    if (days.size !== 7) ctx.addIssue({ code: 'custom', path: [], message: 'Cada día de la semana debe aparecer una vez.' });
  });

export const bookingRulesSchema = z.strictObject({
  windowDays: z.number().int().min(1).max(LIMITS.bookingWindowMaxDays),
  minLeadMinutes: z.number().int().min(0).max(1440),
  maxActivePerPhone: z.number().int().min(1).max(LIMITS.maxActivePerPhoneMax),
});

const logoField = z.union(
  [
    z.literal(''),
    z
      .string()
      .regex(/^\/[A-Za-z0-9._/-]+$/, 'Ruta de logo inválida.')
      .refine((v) => !v.includes('..'), 'Ruta de logo inválida.'),
    z.string().max(2000).regex(/^https:\/\/[^\s"'<>]+$/, 'Usa una URL https.'),
    z
      .string()
      .max(LIMITS.logoDataUrlMaxChars, 'El logo pesa demasiado (máximo 2 MB).')
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, 'Sube una imagen PNG, JPG o WebP.'),
  ],
  { error: 'Logo inválido.' },
);

const templateText = z
  .string()
  .transform((v) => v.replace(/\r\n?/g, '\n').trim())
  .pipe(z.string().max(TEMPLATE_MAX_CHARS, `Máximo ${TEMPLATE_MAX_CHARS} caracteres.`));

/** Karen's message texts; '' goes back to the original. Only the kinds sent change. */
export const templatesSchema = z
  .strictObject({ confirmation: templateText, reminder: templateText, rescheduled: templateText, cancelled: templateText })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'No hay cambios.');

export const notificationsSchema = z
  .strictObject({
    whatsappEnabled: z.boolean(),
    confirmations: z.boolean(),
    reminders: z.boolean(),
    changes: z.boolean(),
    reminderMinutes: z
      .number()
      .int()
      .refine((v) => REMINDER_MINUTES_OPTIONS.includes(v), 'Elige cuánto antes se envía el recordatorio.'),
    reminderMode: z.enum(REMINDER_MODES, { error: 'Elige cuándo se envía el recordatorio.' }),
    reminderTime: z.enum(REMINDER_TIME_OPTIONS, { error: 'Elige la hora del recordatorio.' }),
    ticketImage: z.boolean(),
    dailyAgenda: z.boolean(),
    templates: templatesSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'No hay cambios.');

export const reconfirmationSchema = z.strictObject({
  status: z.enum(['confirmed', 'review'], { error: 'Elige si ya confirmó o queda por revisar.' }),
});

export const whatsappTestSchema = z.strictObject({ phone: phoneField });

export const settingsUpdateSchema = z
  .strictObject({
    businessName: z
      .string()
      .transform((v) => v.replace(/\s+/g, ' ').trim())
      .pipe(z.string().min(2, 'Nombre demasiado corto.').max(LIMITS.businessNameMax, 'Nombre demasiado largo.')),
    phone: phoneField,
    instagramUrl: z.union([
      z.literal(''),
      z
        .string()
        .trim()
        .regex(/^https:\/\/(www\.)?instagram\.com\/[A-Za-z0-9._]+\/?$/, 'Usa el enlace del perfil: https://www.instagram.com/usuario'),
    ]),
    logoUrl: logoField,
    themeColors: z.strictObject({
      primary: hexColor,
      secondary: hexColor,
      accent: hexColor,
      background: hexColor,
      text: hexColor,
    }),
    workingHours: workingHoursSchema,
    services: servicesSchema,
    booking: bookingRulesSchema,
    notifications: notificationsSchema,
  })
  .partial();

// ---------- loyalty and raffles (beta) ----------

const cleanText = (min, max, emptyMessage) =>
  z
    .string({ error: emptyMessage })
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(min, emptyMessage).max(max, `Máximo ${max} caracteres.`));

export const loyaltyQuerySchema = z.object({
  q: searchParam,
  view: z.enum(['all', 'ready']).default('all'),
  page: pageParam,
  limit: limitParam,
});

const wholeIn = (min, max) => z.number({ error: 'Usa un número entero.' }).int('Usa un número entero.').min(min, `Mínimo ${min}.`).max(max, `Máximo ${max}.`);

export const loyaltyRulesSchema = z
  .strictObject({
    prizes: z
      .array(z.strictObject({ at: wholeIn(1, LOYALTY_LIMITS.bottlesMax), reward: cleanText(LOYALTY_LIMITS.rewardMin, LOYALTY_LIMITS.rewardMax, 'Escribe el premio.') }))
      .min(1, 'Deja al menos un premio.')
      .max(LOYALTY_LIMITS.prizesMax, `Máximo ${LOYALTY_LIMITS.prizesMax} premios.`)
      .transform((list) => [...list].sort((a, b) => a.at - b.at)),
    since: z.union([z.literal(''), dateString]),
    bonusSince: z.union([z.literal(''), dateString]),
    returnBottles: wholeIn(0, LOYALTY_LIMITS.bonusMax),
    returnDays: wholeIn(LOYALTY_LIMITS.returnDaysMin, LOYALTY_LIMITS.returnDaysMax),
    referralBottles: wholeIn(0, LOYALTY_LIMITS.bonusMax),
    referralEvery: wholeIn(0, LOYALTY_LIMITS.referralEveryMax),
    referralReward: cleanText(LOYALTY_LIMITS.rewardMin, LOYALTY_LIMITS.rewardMax, 'Escribe el premio.'),
    ticketMonths: wholeIn(1, LOYALTY_LIMITS.ticketMonthsMax),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.prizes.map((p) => p.at)).size !== v.prizes.length) ctx.addIssue({ code: 'custom', path: ['prizes'], message: 'Hay dos premios con las mismas pinturas.' });
    // An empty list already has its own error, and this check still runs.
    else if (v.prizes.length && v.prizes[v.prizes.length - 1].at < LOYALTY_LIMITS.bottlesMin) ctx.addIssue({ code: 'custom', path: ['prizes'], message: `El premio mayor pide al menos ${LOYALTY_LIMITS.bottlesMin} pinturas.` });
  });

/** `at`: bottles of the chosen prize (source 'card'). Without startsOn it is valid from today. */
export const loyaltyTicketSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('card'), at: wholeIn(1, LOYALTY_LIMITS.bottlesMax), startsOn: dateString.optional() }),
  z.strictObject({ source: z.literal('referrals'), startsOn: dateString.optional() }),
]);
export const loyaltyTicketsQuerySchema = z.object({
  q: searchParam,
  view: z.enum(['active', 'used', 'expired', 'all']).default('active'),
  page: pageParam,
  limit: limitParam,
});
export const goldCodeParamsSchema = z.object({ code: z.string().transform(cleanGoldCode).pipe(z.string().regex(GOLD_CODE_REGEX, 'Código inválido.')) });
export const loyaltyTicketUseSchema = z.strictObject({ used: z.boolean() });
export const loyaltyReferralSchema = z.strictObject({ clientId: objectIdString });
export const loyaltyReferralParamsSchema = z.object({ id: objectIdString, clientId: objectIdString });

export const loyaltyAdjustSchema = z.strictObject({
  delta: z
    .number({ error: 'Indica cuántas pinturas.' })
    .int('Usa un número entero.')
    .min(-LOYALTY_LIMITS.adjustMax, `Máximo ${LOYALTY_LIMITS.adjustMax} a la vez.`)
    .max(LOYALTY_LIMITS.adjustMax, `Máximo ${LOYALTY_LIMITS.adjustMax} a la vez.`)
    .refine((v) => v !== 0, 'Indica cuántas pinturas.'),
  reason: cleanText(LOYALTY_LIMITS.reasonMin, LOYALTY_LIMITS.reasonMax, 'Escribe el motivo.'),
});

export const raffleSchema = z
  .strictObject({
    title: cleanText(RAFFLE_LIMITS.titleMin, RAFFLE_LIMITS.titleMax, 'Ponle un nombre al sorteo.'),
    prize: cleanText(RAFFLE_LIMITS.prizeMin, RAFFLE_LIMITS.prizeMax, 'Escribe el premio.'),
    startDate: dateString,
    endDate: dateString,
    entryMode: z.enum(RAFFLE_ENTRY_MODES, { error: 'Elige cómo participan.' }),
    winnersCount: z
      .number({ error: 'Indica cuántas ganadoras.' })
      .int('Usa un número entero.')
      .min(1, 'Al menos una ganadora.')
      .max(RAFFLE_LIMITS.winnersMax, `Máximo ${RAFFLE_LIMITS.winnersMax} ganadoras.`),
  })
  .superRefine((v, ctx) => {
    if (v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Debe ser igual o posterior al inicio.' });
    else if (diffDays(v.startDate, v.endDate) > RAFFLE_LIMITS.rangeMaxDays) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Máximo un año.' });
  });

export const raffleClientSchema = z.strictObject({ clientId: objectIdString });
export const raffleClientParamsSchema = z.object({ id: objectIdString, clientId: objectIdString });
/** `early`: the panel confirmed that it draws before the last day of the raffle. */
export const raffleDrawSchema = z.strictObject({ early: z.boolean().default(false) });
export const raffleReplaceSchema = z.strictObject({ reason: cleanText(3, RAFFLE_LIMITS.reasonMax, 'Escribe el motivo.') });
export const raffleDeliveredSchema = z.strictObject({ delivered: z.boolean() });

/** Flattens zod issues into the API error format: [{ path, message }]. */
export function issuesToDetails(error) {
  return (error?.issues || []).map((i) => ({ path: i.path.join('.'), message: i.message }));
}

/** { field: firstMessage } from a schema, for inline form errors in the UI ({} when valid). */
export function fieldErrorsFor(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return {};
  const errors = {};
  for (const d of issuesToDetails(result.error)) if (!errors[d.path]) errors[d.path] = d.message;
  return errors;
}
