// Light charts made of plain elements and theme colors (no chart library). Bars are
// decorative; every value is also written as text, and screen readers get one sentence per bar.

import { formatDuration, formatWeekdayDayMonth, pluralize } from '@shared/format.js';
import { hourLabel, percent } from './analyticsModel';

const citas = (n) => pluralize(n, 'cita', 'citas');

/**
 * Vertical columns. items: [{ key, label, value, srText, muted?, note? }]. The tallest bar uses
 * the brand gradient; muted ones (closed days) are drawn faint.
 */
function ColumnChart({ caption, items, scroll = false }) {
  const max = Math.max(0, ...items.map((i) => i.value));
  return (
    <figure className="m-0">
      <figcaption className="sr-only">{caption}</figcaption>
      {/* A region that may scroll must be reachable with the keyboard. */}
      <div
        className={scroll ? '-mx-1 overflow-x-auto rounded-xl px-1 pb-1 [scrollbar-width:thin]' : ''}
        {...(scroll ? { tabIndex: 0, role: 'region', 'aria-label': caption } : {})}
      >
        {/* With many columns (hours) the chart keeps ~3rem per bar and scrolls sideways on phones. */}
        <ul className="flex h-48 w-full items-stretch gap-1.5 sm:gap-2" style={scroll ? { minWidth: `${items.length * 3}rem` } : undefined}>
          {items.map((item) => {
            const height = max ? Math.max(item.value ? 6 : 0, Math.round((item.value / max) * 100)) : 0;
            const top = max > 0 && item.value === max;
            return (
              <li key={item.key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                <span className="sr-only">{item.srText}</span>
                <span aria-hidden="true" className={`text-xs font-semibold tabular-nums ${item.value ? 'text-ink' : 'text-ink-3'}`}>
                  {item.value}
                </span>
                <span aria-hidden="true" className="flex w-full flex-1 items-end justify-center">
                  <span
                    className={`block w-full max-w-[2.75rem] rounded-t-xl transition-[height] duration-500 ${
                      item.muted ? 'bg-ink-3/15' : top ? 'bg-brand-grad' : 'bg-secondary'
                    }`}
                    style={{ height: item.value ? `${height}%` : '3px' }}
                  />
                </span>
                <span aria-hidden="true" className={`text-center text-[0.7rem] font-semibold leading-tight ${item.muted ? 'text-ink-3' : 'text-ink-2'}`}>
                  {item.label}
                  {item.note ? <span className="block font-normal text-ink-3">{item.note}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </figure>
  );
}

export function WeekdayChart({ days }) {
  return (
    <ColumnChart
      caption="Citas por día de la semana, sin contar las canceladas."
      items={days.map((d) => ({
        key: d.dayOfWeek,
        label: d.shortLabel,
        value: d.count,
        muted: !d.isOpen && !d.count,
        note: !d.isOpen ? 'cerrado' : null,
        srText: `${d.label}: ${citas(d.count)}${d.isOpen ? '' : ' (día cerrado)'}.`,
      }))}
    />
  );
}

export function HourChart({ hours }) {
  return (
    <ColumnChart
      caption="Citas por hora de inicio, sin contar las canceladas."
      scroll
      items={hours.map((h) => ({
        key: h.hour,
        label: hourLabel(h.hour),
        value: h.count,
        srText: `A las ${hourLabel(h.hour)}: ${citas(h.count)}.`,
      }))}
    />
  );
}

/** Horizontal bars, one row per service. */
export function ServiceBars({ services }) {
  const max = Math.max(0, ...services.map((s) => s.count));
  return (
    <ul className="space-y-3.5">
      {services.map((s, index) => {
        const width = max ? Math.max(s.count ? 4 : 0, Math.round((s.count / max) * 100)) : 0;
        return (
          <li key={s.key}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-sm font-semibold text-ink" title={s.name}>
                {s.name}
              </p>
              <p className="shrink-0 text-sm tabular-nums text-ink-2">
                <span className="font-semibold text-ink">{s.count}</span> <span className="text-xs">({percent(s.share)})</span>
              </p>
            </div>
            <span aria-hidden="true" className="mt-1.5 block h-2.5 w-full overflow-hidden rounded-full bg-primary-soft">
              <span className={`block h-full rounded-full transition-[width] duration-500 ${index === 0 ? 'bg-brand-grad' : 'bg-accent'}`} style={{ width: `${width}%` }} />
            </span>
            <p className="mt-1 text-xs text-ink-3">
              {formatDuration(s.minutes)} reservadas
              {s.cancelled ? ` · ${pluralize(s.cancelled, 'cancelada', 'canceladas')}` : ''}
              {s.noShow ? ` · ${pluralize(s.noShow, 'sin asistencia', 'sin asistencia')}` : ''}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** New vs returning clients as one split bar with its legend. */
export function ClientsSplit({ clients }) {
  const newPct = clients.total ? Math.round((clients.new / clients.total) * 100) : 0;
  return (
    <div>
      <span aria-hidden="true" className="flex h-3 w-full overflow-hidden rounded-full bg-primary-soft">
        <span className="block h-full bg-brand-grad" style={{ width: `${newPct}%` }} />
        <span className="block h-full flex-1 bg-secondary" />
      </span>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-brand-grad" />
          Nuevas: <strong className="tabular-nums text-ink">{clients.new}</strong>
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-secondary" />
          Ya habían venido: <strong className="tabular-nums text-ink">{clients.returning}</strong>
        </li>
      </ul>
    </div>
  );
}

export function BusiestDays({ days }) {
  if (!days.length) return <p className="text-sm text-ink-3">Todavía no hay días con citas en este periodo.</p>;
  return (
    <ol className="space-y-2">
      {days.map((d, index) => (
        <li key={d.date} className="flex items-center justify-between gap-3 rounded-xl bg-secondary-soft/60 px-3 py-2">
          <span className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface text-xs font-bold text-primary-ink">
              {index + 1}
            </span>
            <span className="truncate text-sm font-semibold text-ink">{formatWeekdayDayMonth(d.date)}</span>
          </span>
          <span className="shrink-0 text-sm tabular-nums text-ink-2">
            {citas(d.count)} · {formatDuration(d.minutes)}
          </span>
        </li>
      ))}
    </ol>
  );
}
