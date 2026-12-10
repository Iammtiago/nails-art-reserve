// Business figures of the Análisis page, computed with one MongoDB aggregation over the
// appointments of the period (and of the previous period of the same length, for the trend).
// Time blocks (kind: 'block') are the salon's own time, never demand: they are left out.

import { APPOINTMENT_STATUS, DAY_NAMES, DAY_SHORT_NAMES, DEFAULT_SETTINGS } from '../../shared/constants.js';
import { dayCapacityMinutes, getDayConfig } from '../../shared/schedule.js';
import { ANALYTICS_RANGES } from '../../shared/schemas.js';
import { addDays, dayOfWeek, toMinutes } from '../../shared/time.js';
import { Appointment } from '../models/index.js';
import { businessNow, getSettingsDoc } from './settings.service.js';

const NOT_BLOCK = { kind: { $ne: 'block' } };
/** Monday-first, like the admin calendar. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_MS = 86_400_000;

/** Share with three decimals (0.457), or null when there is nothing to divide by. */
export function ratio(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null;
}

/** Relative change (0.25 = +25 %), or null without a previous figure to compare with. */
function change(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 1000) / 1000;
}

/** Difference of two shares in points of share (0.05 = 5 points), or null if one is missing. */
function shareDiff(current, previous) {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 1000) / 1000;
}

/** Last N days up to today (inclusive) and the N days before them. */
export function analyticsPeriods(range, today) {
  const days = ANALYTICS_RANGES[range];
  const from = addDays(today, -(days - 1));
  const previousTo = addDays(from, -1);
  return { days, from, to: today, previousFrom: addDays(previousTo, -(days - 1)), previousTo };
}

const isCancelled = { $eq: ['$category', 'cancelled'] };
const isActive = { $ne: ['$category', 'cancelled'] };
const countIf = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
const civilDate = (expr) => ({ $dateFromString: { dateString: expr, format: '%Y-%m-%d' } });

function pipeline({ from, to, previousFrom, today, timezone }) {
  const current = { current: true };
  const currentActive = { current: true, category: { $ne: 'cancelled' } };
  return [
    { $match: { date: { $gte: previousFrom, $lte: to }, ...NOT_BLOCK } },
    {
      $project: {
        date: 1,
        timeSlot: 1,
        serviceKey: 1,
        serviceName: 1,
        durationMinutes: 1,
        clientPhone: 1,
        createdAt: 1,
        rescheduledAt: 1,
        rescheduledBy: 1,
        rescheduleCount: 1,
        source: { $ifNull: ['$source', 'online'] },
        current: { $gte: ['$date', from] },
        // A past appointment still «confirmed» was never marked as attended: a no-show
        // (or a visit nobody marked). Today's still count as pending.
        category: {
          $switch: {
            branches: [
              { case: { $eq: ['$status', APPOINTMENT_STATUS.CANCELLED] }, then: 'cancelled' },
              { case: { $eq: ['$status', APPOINTMENT_STATUS.COMPLETED] }, then: 'completed' },
              { case: { $lt: ['$date', today] }, then: 'noShow' },
            ],
            default: 'pending',
          },
        },
      },
    },
    {
      $facet: {
        status: [{ $match: current }, { $group: { _id: '$category', count: { $sum: 1 } } }],
        previous: [{ $match: { current: false } }, { $group: { _id: '$category', count: { $sum: 1 } } }],
        services: [
          { $match: current },
          {
            $group: {
              _id: '$serviceKey',
              name: { $last: '$serviceName' },
              count: countIf(isActive),
              minutes: { $sum: { $cond: [isActive, '$durationMinutes', 0] } },
              cancelled: countIf(isCancelled),
              completed: countIf({ $eq: ['$category', 'completed'] }),
              noShow: countIf({ $eq: ['$category', 'noShow'] }),
            },
          },
        ],
        weekdays: [
          { $match: currentActive },
          { $group: { _id: { $dayOfWeek: civilDate('$date') }, count: { $sum: 1 }, minutes: { $sum: '$durationMinutes' } } },
        ],
        hours: [{ $match: currentActive }, { $group: { _id: { $substrBytes: ['$timeSlot', 0, 2] }, count: { $sum: 1 } } }],
        busiestDays: [
          { $match: currentActive },
          { $group: { _id: '$date', count: { $sum: 1 }, minutes: { $sum: '$durationMinutes' } } },
          { $sort: { count: -1, minutes: -1, _id: 1 } },
          { $limit: 5 },
        ],
        // Days between the day it was booked (in the salon's time zone) and the appointment day.
        leadTime: [
          { $match: { current: true, createdAt: { $type: 'date' } } },
          {
            $project: {
              lead: {
                $max: [
                  0,
                  {
                    $divide: [
                      {
                        $subtract: [
                          civilDate('$date'),
                          civilDate({ $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone } }),
                        ],
                      },
                      DAY_MS,
                    ],
                  },
                ],
              },
            },
          },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              average: { $avg: '$lead' },
              sameDay: countIf({ $lt: ['$lead', 1] }),
              oneToTwo: countIf({ $and: [{ $gte: ['$lead', 1] }, { $lte: ['$lead', 2] }] }),
              threeToSeven: countIf({ $and: [{ $gte: ['$lead', 3] }, { $lte: ['$lead', 7] }] }),
              moreThanWeek: countIf({ $gt: ['$lead', 7] }),
            },
          },
        ],
        reschedules: [
          { $match: { current: true, $or: [{ rescheduleCount: { $gt: 0 } }, { rescheduledAt: { $type: 'date' } }] } },
          {
            $group: {
              _id: null,
              appointments: { $sum: 1 },
              moves: { $sum: { $max: [1, { $ifNull: ['$rescheduleCount', 1] }] } },
              lastByClient: countIf({ $eq: ['$rescheduledBy', 'client'] }),
              lastBySalon: countIf({ $eq: ['$rescheduledBy', 'admin'] }),
            },
          },
        ],
        sources: [{ $match: current }, { $group: { _id: '$source', count: { $sum: 1 } } }],
        // Phones stay on the server: they only tell new clients from returning ones.
        phones: [{ $match: current }, { $group: { _id: '$clientPhone' } }],
      },
    },
  ];
}

function byCategory(rows) {
  const counts = { completed: 0, cancelled: 0, noShow: 0, pending: 0 };
  for (const row of rows || []) if (row._id in counts) counts[row._id] = row.count;
  const appointments = counts.completed + counts.cancelled + counts.noShow + counts.pending;
  return {
    appointments,
    ...counts,
    // Of the appointments whose time already came (not cancelled): how many were attended.
    attendanceRate: ratio(counts.completed, counts.completed + counts.noShow),
    cancellationRate: ratio(counts.cancelled, appointments),
    noShowRate: ratio(counts.noShow, counts.completed + counts.noShow),
  };
}

function openHours(settings) {
  const hours = new Set();
  for (const day of settings.workingHours || []) {
    if (!day.isOpen) continue;
    const open = Math.floor(toMinutes(day.openTime) / 60);
    const close = Math.ceil(toMinutes(day.closeTime) / 60);
    for (let h = open; h < close; h += 1) hours.add(h);
  }
  return hours;
}

function capacityMinutes(settings, from, to) {
  const blocked = new Set((settings.blockedDates || []).map((b) => b.date));
  let total = 0;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (!blocked.has(date)) total += dayCapacityMinutes(getDayConfig(settings.workingHours, date));
  }
  return total;
}

/**
 * Minutes of the salon's own time blocks (not released) in the period, on days that were not
 * blocked whole (those are already out of the capacity).
 */
async function blockedMinutesIn(from, to, settings) {
  const blockedDates = (settings.blockedDates || []).map((b) => b.date);
  const [row] = await Appointment.aggregate([
    {
      $match: {
        kind: 'block',
        status: { $ne: APPOINTMENT_STATUS.CANCELLED },
        date: { $gte: from, $lte: to, $nin: blockedDates },
      },
    },
    { $group: { _id: null, minutes: { $sum: '$durationMinutes' } } },
  ]);
  return row?.minutes || 0;
}

/**
 * Aggregated figures for the Análisis page. Never returns names, phones or codes.
 * @param {{ range: '30d'|'90d'|'365d' }} query
 */
export async function getAnalytics({ range }) {
  const settings = await getSettingsDoc();
  const now = businessNow(settings);
  const timezone = settings.timezone || DEFAULT_SETTINGS.timezone;
  const period = analyticsPeriods(range, now.date);

  const [facets] = await Appointment.aggregate(pipeline({ ...period, today: now.date, timezone }));
  const phones = (facets.phones || []).map((p) => p._id).filter(Boolean);

  const [returning, upcoming, salonBlockedMinutes] = await Promise.all([
    phones.length
      ? Appointment.distinct('clientPhone', {
          clientPhone: { $in: phones },
          date: { $lt: period.from },
          // «Ya habían venido»: an earlier appointment she only cancelled does not make her returning.
          status: { $ne: APPOINTMENT_STATUS.CANCELLED },
          ...NOT_BLOCK,
        }).then((r) => r.length)
      : 0,
    Appointment.countDocuments({ date: { $gt: now.date }, status: APPOINTMENT_STATUS.CONFIRMED, ...NOT_BLOCK }),
    blockedMinutesIn(period.from, period.to, settings),
  ]);

  const totals = byCategory(facets.status);
  const previous = byCategory(facets.previous);
  const activeTotal = totals.appointments - totals.cancelled;

  const activeServiceNames = new Map((settings.services || []).map((s) => [s.key, s]));
  const byService = (facets.services || [])
    .map((s) => ({
      key: s._id,
      name: activeServiceNames.get(s._id)?.name || s.name,
      count: s.count,
      minutes: s.minutes,
      cancelled: s.cancelled,
      completed: s.completed,
      noShow: s.noShow,
      share: ratio(s.count, activeTotal),
    }))
    .sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.name.localeCompare(b.name));

  const weekdayRows = new Map((facets.weekdays || []).map((w) => [w._id - 1, w]));
  const byWeekday = WEEKDAY_ORDER.map((dow) => {
    const day = (settings.workingHours || []).find((d) => d.dayOfWeek === dow);
    return {
      dayOfWeek: dow,
      label: DAY_NAMES[dow],
      shortLabel: DAY_SHORT_NAMES[dow],
      isOpen: Boolean(day?.isOpen),
      count: weekdayRows.get(dow)?.count || 0,
      minutes: weekdayRows.get(dow)?.minutes || 0,
    };
  });

  const hourCounts = new Map((facets.hours || []).map((h) => [Number(h._id), h.count]));
  const hours = new Set([...openHours(settings), ...hourCounts.keys()]);
  const byHour = [...hours]
    .filter((h) => Number.isInteger(h) && h >= 0 && h <= 23)
    .sort((a, b) => a - b)
    .map((hour) => ({ hour, count: hourCounts.get(hour) || 0 }));

  const busiestDays = (facets.busiestDays || []).map((d) => ({ date: d._id, dayOfWeek: dayOfWeek(d._id), count: d.count, minutes: d.minutes }));

  const lead = facets.leadTime?.[0];
  const reschedules = facets.reschedules?.[0];
  const sourceCounts = Object.fromEntries((facets.sources || []).map((s) => [s._id, s.count]));
  const bookedMinutes = byService.reduce((sum, s) => sum + s.minutes, 0);
  // Time the salon reserved for itself (time blocks) was never available to clients.
  const capacity = Math.max(0, capacityMinutes(settings, period.from, period.to) - salonBlockedMinutes);

  return {
    range,
    days: period.days,
    period: { from: period.from, to: period.to },
    previousPeriod: { from: period.previousFrom, to: period.previousTo },
    now,
    totals,
    previous,
    trend: {
      appointments: change(totals.appointments, previous.appointments),
      completed: change(totals.completed, previous.completed),
      cancelled: change(totals.cancelled, previous.cancelled),
      attendanceRate: shareDiff(totals.attendanceRate, previous.attendanceRate),
      cancellationRate: shareDiff(totals.cancellationRate, previous.cancellationRate),
    },
    byService,
    byWeekday,
    byHour,
    busiestDays,
    clients: {
      total: phones.length,
      new: phones.length - returning,
      returning,
      newShare: ratio(phones.length - returning, phones.length),
    },
    leadTime: {
      averageDays: lead ? Math.round(lead.average * 10) / 10 : null,
      sameDay: lead?.sameDay || 0,
      oneToTwoDays: lead?.oneToTwo || 0,
      threeToSevenDays: lead?.threeToSeven || 0,
      moreThanWeek: lead?.moreThanWeek || 0,
    },
    reschedules: {
      appointments: reschedules?.appointments || 0,
      moves: reschedules?.moves || 0,
      lastByClient: reschedules?.lastByClient || 0,
      lastBySalon: reschedules?.lastBySalon || 0,
      rate: ratio(reschedules?.appointments || 0, totals.appointments),
    },
    sources: {
      online: sourceCounts.online || 0,
      admin: sourceCounts.admin || 0,
      onlineShare: ratio(sourceCounts.online || 0, totals.appointments),
    },
    occupancy: {
      bookedMinutes,
      capacityMinutes: capacity,
      blockedMinutes: salonBlockedMinutes,
      rate: capacity ? Math.min(1, ratio(bookedMinutes, capacity)) : null,
    },
    upcoming: { appointments: upcoming },
  };
}
