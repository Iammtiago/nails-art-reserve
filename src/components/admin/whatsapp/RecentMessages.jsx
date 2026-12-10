'use client';

import { AlertCircle, CalendarDays, ChevronDown, Clock, History, ImageIcon, MessageCircle, RotateCw, Sparkles, Ticket } from 'lucide-react';
import { useState } from 'react';
import { formatTime, formatTimeRange, formatWeekdayDayMonth } from '@shared/format.js';
import { addDays } from '@shared/time.js';
import { formatPhone } from '@shared/phone.js';
import { formatInstant } from '@/components/admin/appointments/appointmentUtils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';
import { EXPIRED_STATUS, KIND_ICONS, KIND_LABELS, MESSAGE_STATUS, UNCERTAIN_STATUS, timeAgo } from './whatsappModel';
import { ChatBubble } from './WhatsAppText';

function isoOrUndefined(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function StatusChip({ status, uncertain, expired }) {
  const meta = (uncertain && UNCERTAIN_STATUS) || (expired && EXPIRED_STATUS) || MESSAGE_STATUS[status] || { label: status || 'Desconocido', tone: 'neutral' };
  return (
    <Badge tone={meta.tone} className="shrink-0">
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${status === 'sending' ? 'animate-pulse' : ''}`} aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

/** «Hoy», «Mañana» or nothing: the day of the appointment at a glance. */
function relativeDay(date, today) {
  if (!date || !today) return '';
  if (date === today) return 'Hoy';
  if (date === addDays(today, 1)) return 'Mañana';
  return '';
}

/**
 * The appointment the message talks about, readable without opening it: day, hours, service and
 * code, plus a warning when the appointment changed since.
 */
function AppointmentDetails({ kind, appointment, today }) {
  if (!appointment?.date || !appointment?.timeSlot) return null;
  const hours = appointment.endTime ? formatTimeRange(appointment.timeSlot, appointment.endTime) : formatTime(appointment.timeSlot);
  const near = relativeDay(appointment.date, today);
  const cancelledSince = appointment.status === 'cancelled' && kind !== 'cancelled';
  return (
    <div className="mt-2 rounded-xl bg-secondary-soft/60 px-3 py-2">
      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-ink">
        <div className="inline-flex items-center gap-1.5">
          <dt className="sr-only">Día de la cita</dt>
          <CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
          <dd className="font-semibold">
            {near ? <span className="mr-1 rounded-md bg-primary px-1.5 py-0.5 text-xs font-bold text-white">{near}</span> : null}
            {formatWeekdayDayMonth(appointment.date)}
          </dd>
        </div>
        <div className="inline-flex items-center gap-1.5">
          <dt className="sr-only">Hora</dt>
          <Clock aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
          <dd className="font-semibold tabular-nums">{hours}</dd>
        </div>
        {appointment.serviceName ? (
          <div className="inline-flex min-w-0 items-center gap-1.5">
            <dt className="sr-only">Servicio</dt>
            <Sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
            <dd className="min-w-0 text-ink-2">{appointment.serviceName}</dd>
          </div>
        ) : null}
        {appointment.bookingCode ? (
          <div className="inline-flex items-center gap-1.5">
            <dt className="sr-only">Código</dt>
            <Ticket aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
            <dd className="font-mono text-xs font-semibold tracking-wider text-ink-2">{appointment.bookingCode}</dd>
          </div>
        ) : null}
      </dl>
      {cancelledSince || appointment.moved ? (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-warning">
          <AlertCircle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          {cancelledSince ? 'Esta cita se canceló después.' : 'Esta cita cambió de día u hora después.'}
        </p>
      ) : null}
    </div>
  );
}

/** One message: who, what, the appointment, its state; the full text opens below. */
export function MessageRow({ item, timezone, today, now, open, onToggle, retrying, disabled, onRetry }) {
  const Icon = KIND_ICONS[item.kind] || MessageCircle;
  const kindLabel = KIND_LABELS[item.kind] || 'Mensaje';
  const at = item.sentAt || item.createdAt;
  const panelId = `mensaje-${item.id}`;
  const who = item.clientName || (item.kind === 'test' ? 'Mensaje de prueba' : 'Sin nombre');

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <div className="tile h-10 w-10 shrink-0">
          <Icon aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="min-w-0 truncate text-sm font-semibold text-ink">
              {kindLabel}
              <span className="font-normal text-ink-3"> · </span>
              {who}
            </p>
            <StatusChip status={item.status} uncertain={item.uncertain} expired={item.expired} />
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
            {item.phone ? <span className="tabular-nums">{formatPhone(item.phone)}</span> : null}
            {at ? (
              <time dateTime={isoOrUndefined(at)} title={formatInstant(at, timezone)}>
                {item.sentAt ? 'Enviado ' : 'Creado '}
                {timeAgo(at, timezone, now).toLowerCase()}
              </time>
            ) : null}
            {item.attempts > 1 ? <span>{item.attempts} intentos</span> : null}
            {item.withImage ? (
              <span className="inline-flex items-center gap-1">
                <ImageIcon aria-hidden="true" className="h-3.5 w-3.5" />
                con ticket QR
              </span>
            ) : null}
          </p>
          <AppointmentDetails kind={item.kind} appointment={item.appointment} today={today} />
          {item.expired ? (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-ink-2">
              <AlertCircle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
              No salió a tiempo y ya no sirve enviarlo.
            </p>
          ) : item.lastError && (item.status === 'failed' || item.status === 'skipped') ? (
            <p
              className={`mt-1.5 flex items-start gap-1.5 text-xs font-medium ${
                item.uncertain ? 'text-warning' : item.status === 'failed' ? 'text-danger' : 'text-ink-2'
              }`}
            >
              <AlertCircle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
              {item.lastError}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap gap-1">
            {item.text ? (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                aria-controls={panelId}
                className="-ml-2 inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-primary-ink transition hover:bg-primary-soft"
              >
                {open ? 'Ocultar mensaje' : 'Ver mensaje'}
                <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
              </button>
            ) : null}
            {item.status === 'failed' && !item.expired ? (
              <Button variant="soft" size="sm" icon={RotateCw} loading={retrying} disabled={disabled} onClick={() => onRetry(item)}>
                Reintentar
              </Button>
            ) : null}
          </div>
          {open && item.text ? (
            <div id={panelId} className="mt-2">
              <ChatBubble text={item.text} side="out" />
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** A list of messages with one open at a time. */
export function MessageList({ items, timezone, today, retryingId, onRetry }) {
  const [openId, setOpenId] = useState(null);
  const now = Date.now();
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => (
        <MessageRow
          key={item.id}
          item={item}
          timezone={timezone}
          today={today}
          now={now}
          open={openId === item.id}
          onToggle={() => setOpenId((current) => (current === item.id ? null : item.id))}
          retrying={retryingId === item.id}
          disabled={Boolean(retryingId) && retryingId !== item.id}
          onRetry={onRetry}
        />
      ))}
    </ul>
  );
}

/** Last automatic messages with their state; failed ones can be sent again. */
export function RecentMessages({ items, timezone, today, retryingId, onRetry, delay = 0 }) {
  return (
    <section
      id="historial"
      aria-labelledby="historial-titulo"
      className="glass enter scroll-mt-24 p-4 sm:p-6"
      style={{ animationDelay: `${Math.min(Math.max(delay, 0), 300)}ms` }}
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-secondary-soft text-primary-ink">
          <History aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id="historial-titulo" className="font-display text-lg font-semibold leading-tight sm:text-xl">
            Últimos mensajes
          </h2>
          <p className="mt-1 text-sm text-ink-2">Cada mensaje automático: a quién, de qué cita y si salió.</p>
        </div>
      </div>

      {items.length ? (
        <MessageList items={items} timezone={timezone} today={today} retryingId={retryingId} onRetry={onRetry} />
      ) : (
        <EmptyState
          icon={MessageCircle}
          title="Todavía no hay mensajes"
          description="Cuando alguien reserve, reagende o cancele, aquí verás cada mensaje y si llegó. También puedes enviar una prueba."
          className="py-8"
        />
      )}
    </section>
  );
}
