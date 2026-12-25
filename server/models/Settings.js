import mongoose from 'mongoose';
import {
  DEFAULT_BOOKING_RULES,
  DEFAULT_SERVICES,
  DEFAULT_SETTINGS,
  DEFAULT_THEME,
  DEFAULT_WORKING_HOURS,
  LIMITS,
  SLOT_DURATION_OPTIONS,
} from '../../shared/constants.js';
import { DEFAULT_LOYALTY, LOYALTY_LIMITS } from '../../shared/loyalty.js';
import {
  DEFAULT_NOTIFICATIONS,
  REMINDER_MINUTES_OPTIONS,
  REMINDER_MODES,
  REMINDER_TIME_OPTIONS,
  TEMPLATE_MAX_CHARS,
} from '../../shared/whatsapp-messages.js';

const { Schema } = mongoose;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const OPTIONAL_TIME_RE = /^(|([01]\d|2[0-3]):([0-5]\d))$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX_RE = /^#[0-9A-F]{6}$/;

const workingDaySchema = new Schema(
  {
    dayOfWeek: { type: Number, required: true, min: 0, max: 6 },
    isOpen: { type: Boolean, default: true },
    openTime: { type: String, required: true, match: TIME_RE },
    closeTime: { type: String, required: true, match: TIME_RE },
    breakStart: { type: String, default: '', match: OPTIONAL_TIME_RE },
    breakEnd: { type: String, default: '', match: OPTIONAL_TIME_RE },
    slotDurationMinutes: { type: Number, required: true, enum: SLOT_DURATION_OPTIONS },
  },
  { _id: false },
);

const serviceSchema = new Schema(
  {
    key: { type: String, required: true, match: /^[a-z0-9-]{1,40}$/ },
    name: { type: String, required: true, trim: true, maxlength: LIMITS.serviceNameMax },
    durationMinutes: { type: Number, required: true, min: 15, max: 240 },
    isActive: { type: Boolean, default: true },
  },
  { _id: false },
);

const blockedDateSchema = new Schema(
  {
    date: { type: String, required: true, match: DATE_RE },
    reason: { type: String, default: '', maxlength: LIMITS.blockReasonMax },
  },
  { _id: false },
);

const colorField = (fallback) => ({ type: String, match: HEX_RE, default: fallback });

const settingsSchema = new Schema(
  {
    // Singleton: there is exactly one settings document, key "main".
    key: { type: String, default: 'main', unique: true },
    businessName: { type: String, default: DEFAULT_SETTINGS.businessName, trim: true, maxlength: LIMITS.businessNameMax },
    phone: { type: String, default: DEFAULT_SETTINGS.phone, match: /^\d{8,15}$/ },
    instagramUrl: { type: String, default: DEFAULT_SETTINGS.instagramUrl, maxlength: 200 },
    logoUrl: { type: String, default: DEFAULT_SETTINGS.logoUrl, maxlength: LIMITS.logoDataUrlMaxChars },
    timezone: { type: String, default: DEFAULT_SETTINGS.timezone },
    themeColors: {
      primary: colorField(DEFAULT_THEME.primary),
      secondary: colorField(DEFAULT_THEME.secondary),
      accent: colorField(DEFAULT_THEME.accent),
      background: colorField(DEFAULT_THEME.background),
      text: colorField(DEFAULT_THEME.text),
    },
    workingHours: {
      type: [workingDaySchema],
      default: () => DEFAULT_WORKING_HOURS.map((d) => ({ ...d })),
      validate: { validator: (v) => Array.isArray(v) && v.length === 7, message: 'El horario debe tener 7 días.' },
    },
    services: {
      type: [serviceSchema],
      default: () => DEFAULT_SERVICES.map((s) => ({ ...s })),
    },
    booking: {
      windowDays: { type: Number, default: DEFAULT_BOOKING_RULES.windowDays, min: 1, max: LIMITS.bookingWindowMaxDays },
      minLeadMinutes: { type: Number, default: DEFAULT_BOOKING_RULES.minLeadMinutes, min: 0, max: 1440 },
      maxActivePerPhone: {
        type: Number,
        default: DEFAULT_BOOKING_RULES.maxActivePerPhone,
        min: 1,
        max: LIMITS.maxActivePerPhoneMax,
      },
    },
    blockedDates: { type: [blockedDateSchema], default: [] },
    // Automatic WhatsApp messages (Evolution API). Documents created before this field read the defaults.
    notifications: {
      whatsappEnabled: { type: Boolean, default: DEFAULT_NOTIFICATIONS.whatsappEnabled },
      confirmations: { type: Boolean, default: DEFAULT_NOTIFICATIONS.confirmations },
      reminders: { type: Boolean, default: DEFAULT_NOTIFICATIONS.reminders },
      changes: { type: Boolean, default: DEFAULT_NOTIFICATIONS.changes },
      reminderMode: { type: String, default: DEFAULT_NOTIFICATIONS.reminderMode, enum: REMINDER_MODES },
      reminderTime: { type: String, default: DEFAULT_NOTIFICATIONS.reminderTime, enum: REMINDER_TIME_OPTIONS },
      reminderMinutes: { type: Number, default: DEFAULT_NOTIFICATIONS.reminderMinutes, enum: REMINDER_MINUTES_OPTIONS },
      ticketImage: { type: Boolean, default: DEFAULT_NOTIFICATIONS.ticketImage },
      dailyAgenda: { type: Boolean, default: DEFAULT_NOTIFICATIONS.dailyAgenda },
      // Karen's own texts; empty = the original message.
      templates: {
        confirmation: { type: String, default: '', maxlength: TEMPLATE_MAX_CHARS },
        reminder: { type: String, default: '', maxlength: TEMPLATE_MAX_CHARS },
        rescheduled: { type: String, default: '', maxlength: TEMPLATE_MAX_CHARS },
        cancelled: { type: String, default: '', maxlength: TEMPLATE_MAX_CHARS },
      },
    },
    // Loyalty card (beta). Edited from Fidelidad, never from Configuración.
    loyalty: {
      prizes: {
        type: [new Schema({ at: { type: Number, required: true }, reward: { type: String, required: true, maxlength: LOYALTY_LIMITS.rewardMax } }, { _id: false })],
        default: () => DEFAULT_LOYALTY.prizes.map((p) => ({ ...p })),
      },
      since: { type: String, default: DEFAULT_LOYALTY.since, match: /^(|\d{4}-\d{2}-\d{2})$/ },
      bonusSince: { type: String, default: DEFAULT_LOYALTY.bonusSince, match: /^(|\d{4}-\d{2}-\d{2})$/ },
      returnBottles: { type: Number, default: DEFAULT_LOYALTY.returnBottles, min: 0, max: LOYALTY_LIMITS.bonusMax },
      returnDays: { type: Number, default: DEFAULT_LOYALTY.returnDays, min: LOYALTY_LIMITS.returnDaysMin, max: LOYALTY_LIMITS.returnDaysMax },
      referralBottles: { type: Number, default: DEFAULT_LOYALTY.referralBottles, min: 0, max: LOYALTY_LIMITS.bonusMax },
      referralEvery: { type: Number, default: DEFAULT_LOYALTY.referralEvery, min: 0, max: LOYALTY_LIMITS.referralEveryMax },
      referralReward: { type: String, default: DEFAULT_LOYALTY.referralReward, maxlength: LOYALTY_LIMITS.rewardMax },
      ticketMonths: { type: Number, default: DEFAULT_LOYALTY.ticketMonths, min: 1, max: LOYALTY_LIMITS.ticketMonthsMax },
    },
    // Hash of the webhook URL last registered in Evolution: the job registers it again only when it
    // changes. A hash, because the URL carries the webhook token.
    whatsappWebhookHash: { type: String, default: '' },
    // Last time the health check asked a dropped WhatsApp to connect again (at most every 30 min).
    whatsappReconnectAt: { type: Date, default: null },
    // Since when the health check sees WhatsApp down (null while it is up): it alerts the first hour.
    whatsappDownSince: { type: Date, default: null },
    // One-time data fixes already applied to this document (see settings.service.js).
    appliedMigrations: { type: [String], default: [] },
  },
  { timestamps: true, minimize: false },
);

export const Settings = mongoose.models.Settings || mongoose.model('Settings', settingsSchema);
