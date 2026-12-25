import { DEFAULT_SETTINGS } from '../../shared/constants.js';
import { withDefaultPrefs } from '../../shared/whatsapp-messages.js';
import { addDays, nowInTimezone } from '../../shared/time.js';
import { currentInstant } from '../lib/clock.js';
import { isDuplicateKey } from '../lib/errors.js';
import { Settings } from '../models/index.js';

/**
 * One-time data fixes, applied once per settings document (idempotent: the id is stored).
 * 2026-11-19: Tiago asked for start times every 30 minutes, so days that started every
 * 60+ minutes move to 30. The admin can still pick another step afterwards.
 * 2026-12-25: the extra bottles for quick returns count from the first day this version runs, so the
 * years of visits before it do not fill every card at once. Editable in Fidelidad → Reglas.
 */
const MIGRATIONS = [
  {
    id: '2026-11-19-starts-every-30',
    update: { $set: { 'workingHours.$[day].slotDurationMinutes': 30 } },
    arrayFilters: [{ 'day.slotDurationMinutes': { $gt: 30 } }],
  },
  {
    id: '2026-12-25-loyalty-bonus-from-today',
    update: (doc) => ({ $set: { 'loyalty.bonusSince': businessNow(doc).date } }),
  },
];

async function applyMigrations(doc) {
  const pending = MIGRATIONS.filter((m) => !(doc.appliedMigrations || []).includes(m.id));
  if (!pending.length) return doc;
  for (const m of pending) {
    await Settings.updateOne(
      { key: 'main', appliedMigrations: { $ne: m.id } },
      { ...(typeof m.update === 'function' ? m.update(doc) : m.update), $addToSet: { appliedMigrations: m.id } },
      { arrayFilters: m.arrayFilters, runValidators: false },
    );
  }
  return Settings.findOne({ key: 'main' }).lean();
}

/** Returns the settings singleton as a plain object, creating it with defaults on first use. */
export async function getSettingsDoc() {
  let doc = await Settings.findOne({ key: 'main' }).lean();
  if (doc) return applyMigrations(doc);
  try {
    await Settings.create({ key: 'main' });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
  doc = await Settings.findOne({ key: 'main' }).lean();
  return applyMigrations(doc);
}

export function businessNow(settings) {
  return nowInTimezone(settings.timezone || DEFAULT_SETTINGS.timezone, currentInstant());
}

/** WhatsApp preferences with defaults filled in (older documents have no `notifications`). */
export function notificationPrefs(settings) {
  return withDefaultPrefs(settings?.notifications);
}

/** What the public portal needs. Never includes admin-only rules or block reasons. */
export function toPublicSettings(settings) {
  const now = businessNow(settings);
  return {
    businessName: settings.businessName,
    phone: settings.phone,
    instagramUrl: settings.instagramUrl,
    logoUrl: settings.logoUrl,
    timezone: settings.timezone,
    themeColors: settings.themeColors,
    workingHours: settings.workingHours,
    services: (settings.services || [])
      .filter((s) => s.isActive)
      .map(({ key, name, durationMinutes }) => ({ key, name, durationMinutes })),
    booking: {
      windowDays: settings.booking.windowDays,
      minLeadMinutes: settings.booking.minLeadMinutes,
      // Shown in «Lo que debes saber»; the server enforces it either way.
      maxActivePerPhone: settings.booking.maxActivePerPhone,
    },
    blockedDates: (settings.blockedDates || []).filter((b) => b.date >= now.date).map((b) => ({ date: b.date })),
    now,
  };
}

/** Full settings for the admin panel. */
export function toAdminSettings(settings) {
  const now = businessNow(settings);
  return {
    businessName: settings.businessName,
    phone: settings.phone,
    instagramUrl: settings.instagramUrl,
    logoUrl: settings.logoUrl,
    timezone: settings.timezone,
    themeColors: settings.themeColors,
    workingHours: settings.workingHours,
    services: settings.services,
    booking: settings.booking,
    blockedDates: [...(settings.blockedDates || [])].sort((a, b) => (a.date < b.date ? -1 : 1)),
    notifications: notificationPrefs(settings),
    updatedAt: settings.updatedAt,
    now,
  };
}

export async function updateSettings(patch) {
  await getSettingsDoc();
  const set = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'booking' || key === 'themeColors' || key === 'notifications') {
      for (const [sub, subValue] of Object.entries(value)) {
        // Templates are saved one by one: editing one never wipes the others.
        if (key === 'notifications' && sub === 'templates') {
          for (const [kind, text] of Object.entries(subValue)) set[`notifications.templates.${kind}`] = text;
        } else {
          set[`${key}.${sub}`] = subValue;
        }
      }
    } else if (key === 'workingHours') {
      set.workingHours = [...value].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
    } else {
      set[key] = value;
    }
  }
  const doc = await Settings.findOneAndUpdate(
    { key: 'main' },
    { $set: set },
    { returnDocument: 'after', runValidators: true, lean: true },
  );
  return doc;
}

export async function blockDate({ date, reason }) {
  const settings = await getSettingsDoc();
  const pruneBefore = addDays(businessNow(settings).date, -60);
  await Settings.updateOne({ key: 'main' }, { $pull: { blockedDates: { date: { $lt: pruneBefore } } } });
  const updated = await Settings.updateOne(
    { key: 'main', 'blockedDates.date': date },
    { $set: { 'blockedDates.$.reason': reason } },
  );
  if (updated.matchedCount === 0) {
    await Settings.updateOne(
      { key: 'main', 'blockedDates.date': { $ne: date } },
      { $push: { blockedDates: { date, reason } } },
    );
  }
  return getSettingsDoc();
}

export async function unblockDate(date) {
  await Settings.updateOne({ key: 'main' }, { $pull: { blockedDates: { date } } });
  return getSettingsDoc();
}
