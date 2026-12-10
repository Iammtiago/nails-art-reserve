'use client';

import { ArrowDown, ArrowRight, MessageCircle } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '@shared/format.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { openStatus } from './landing-utils';

const DOT_TONES = {
  open: 'bg-success',
  break: 'bg-warning',
  closed: 'bg-ink-3',
};

// The menu shows the whole card up to this many services; the rest are one tap away in the agenda.
const MENU_LIMIT = 8;

function StatusLine({ status }) {
  if (!status) return null;
  return (
    <p className="flex items-center gap-2.5 text-sm text-ink-2">
      <span className="relative flex h-2 w-2" aria-hidden="true">
        <span className={`relative inline-flex h-2 w-2 rounded-full ${DOT_TONES[status.tone] || DOT_TONES.closed}`} />
      </span>
      {status.label}
    </p>
  );
}

/** The salon's service menu, set like the printed card on the wall. Every row starts a booking. */
function ServiceMenu({ services, onPickService }) {
  if (!services.length) return null;
  const shown = services.slice(0, MENU_LIMIT);
  const more = services.length - shown.length;
  return (
    <div className="band hidden rounded-[var(--radius-card)] px-8 pb-7 pt-8 lg:block">
      <h2 className="font-display text-[1.95rem] font-medium italic leading-tight">¿Qué te haces hoy?</h2>
      <p className="on-band-2 mt-1 text-[0.95rem]">Toca un servicio y elige tu hora.</p>
      <ul className="rule-band mt-5 border-t">
        {shown.map((service) => (
          <li key={service.key} className="rule-band border-b">
            <button
              type="button"
              onClick={() => onPickService(service)}
              className="group flex min-h-[56px] w-full items-end gap-3 py-3.5 text-left"
            >
              {/* Dot leader: a dotted rule under the whole cell, masked by the band colour behind the words. */}
              <span className="relative min-w-0 flex-1 font-display text-[1.12rem] leading-snug before:absolute before:inset-x-0 before:bottom-[0.38em] before:border-b before:border-dotted before:border-current before:opacity-50 before:content-['']">
                <span className="relative bg-primary pr-2 [box-decoration-break:clone] [-webkit-box-decoration-break:clone]">{service.name}</span>
              </span>
              <span className="on-band-2 relative shrink-0 text-sm tabular-nums">{formatDuration(service.durationMinutes)}</span>
              <span className="sr-only">: reservar</span>
              <ArrowRight
                aria-hidden="true"
                className="mb-0.5 h-4 w-4 shrink-0 opacity-60 transition duration-200 group-hover:translate-x-0.5 group-hover:opacity-100"
              />
            </button>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <a href="#reservar" className="on-band-2 mt-4 inline-block text-sm underline">
          y {more} {more === 1 ? 'servicio más' : 'servicios más'} en la agenda
        </a>
      ) : null}
    </div>
  );
}

export function Hero({ settings, onPickService }) {
  const status = useMemo(() => openStatus(settings), [settings]);
  return (
    <section id="inicio" className="px-4 pb-16 pt-8 sm:px-6 sm:pb-24 sm:pt-14" aria-labelledby="hero-title">
      <div className="mx-auto max-w-6xl">
        <StatusLine status={status} />
        <h1
          id="hero-title"
          className="mt-6 font-display text-[clamp(2.75rem,9vw,6rem)] font-medium leading-[0.98] tracking-[-0.022em]"
        >
          <span className="block">Arte y color</span>
          <span className="stroke-in block pr-[0.12em] italic text-accent-ink">en cada detalle.</span>
        </h1>

        <div className="mt-10 grid gap-12 lg:mt-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:gap-20">
          <div className="max-w-xl">
            <p className="text-pretty text-lg leading-relaxed text-ink-2 sm:text-xl">
              <span className="text-ink">Tu momento de consentirte comienza aquí.</span> Elige tu servicio, el día y la hora, y en
              menos de un minuto tendrás tu cita confirmada con tu ticket QR.
            </p>

            <div className="mt-8 flex flex-col gap-3 min-[420px]:flex-row">
              <a href="#reservar" className="btn btn-primary btn-lg">
                Agendar mi cita
                <ArrowDown aria-hidden="true" className="h-4 w-4 opacity-80" />
              </a>
              {settings.phone ? (
                <a href={whatsappLink(settings.phone)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-lg">
                  <MessageCircle aria-hidden="true" className="h-5 w-5" />
                  Escríbenos
                  <span className="sr-only"> por WhatsApp (se abre en otra pestaña)</span>
                </a>
              ) : null}
            </div>

            <p className="mt-6 text-sm text-ink-2">
              <span className="whitespace-nowrap">Lista en 1 minuto</span> · <span className="whitespace-nowrap">Ticket con código QR</span> ·{' '}
              <span className="whitespace-nowrap">Sin crear cuenta</span>
            </p>
          </div>

          <ServiceMenu services={settings.services || []} onPickService={onPickService} />
        </div>
      </div>
    </section>
  );
}
