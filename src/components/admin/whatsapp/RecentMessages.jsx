'use client';

import { AlertCircle, ChevronDown, History, MessageCircle, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { formatPhone } from '@shared/phone.js';
import { formatInstant } from '@/components/admin/appointments/appointmentUtils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';
import { KIND_ICONS, KIND_LABELS, MESSAGE_STATUS, UNCERTAIN_STATUS, timeAgo } from './whatsappModel';
import { ChatBubble } from './WhatsAppText';

function isoOrUndefined(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function StatusChip({ status, uncertain }) {
  const meta = (uncertain && UNCERTAIN_STATUS) || MESSAGE_STATUS[status] || { label: status || 'Desconocido', tone: 'neutral' };
  return (
    <Badge tone={meta.tone} className="shrink-0">
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${status === 'sending' ? 'animate-pulse' : ''}`} aria-hidden="true" />
      {meta.label}
    </Badge>
  );
}

function MessageRow({ item, timezone, now, open, onToggle, retrying, disabled, onRetry }) {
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
            <StatusChip status={item.status} uncertain={item.uncertain} />
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-ink-3">
            {item.phone ? <span className="tabular-nums">{formatPhone(item.phone)}</span> : null}
            {at ? (
              <time dateTime={isoOrUndefined(at)} title={formatInstant(at, timezone)}>
                {timeAgo(at, timezone, now)}
              </time>
            ) : null}
            {item.attempts > 1 ? <span>{item.attempts} intentos</span> : null}
          </p>
          {item.lastError && (item.status === 'failed' || item.status === 'skipped') ? (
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
            {item.status === 'failed' ? (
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

/** Last automatic messages with their state; failed ones can be sent again. */
export function RecentMessages({ items, timezone, retryingId, onRetry, delay = 0 }) {
  const [openId, setOpenId] = useState(null);
  const now = Date.now();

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
          <p className="mt-1 text-sm text-ink-2">Cada mensaje automático: a quién, cuándo y si salió.</p>
        </div>
      </div>

      {items.length ? (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <MessageRow
              key={item.id}
              item={item}
              timezone={timezone}
              now={now}
              open={openId === item.id}
              onToggle={() => setOpenId((current) => (current === item.id ? null : item.id))}
              retrying={retryingId === item.id}
              disabled={Boolean(retryingId) && retryingId !== item.id}
              onRetry={onRetry}
            />
          ))}
        </ul>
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
