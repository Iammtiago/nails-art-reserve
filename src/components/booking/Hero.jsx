'use client';

import { ArrowDown, CalendarHeart, CheckCircle2, ChevronRight, Clock, MessageCircle, QrCode, Sparkles, Timer, UserRoundCheck } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '@shared/format.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { serviceIcon } from './booking-utils';
import { openStatus, sampleQrCells } from './landing-utils';

const STATUS_TONES = {
  open: 'bg-success-soft text-success',
  break: 'bg-warning-soft text-warning',
  closed: 'bg-primary-soft text-ink-2',
};

const PERKS = [
  { icon: Timer, label: 'Lista en 1 minuto', hint: 'Sin llamadas ni esperas' },
  { icon: QrCode, label: 'Ticket con QR', hint: 'Guárdalo en tu galería' },
  { icon: UserRoundCheck, label: 'Sin crear cuenta', hint: 'Tu teléfono es tu llave' },
];

// The hero card lists this many services; the wizard below always shows all of them.
const MENU_LIMIT = 6;

function StatusChip({ status }) {
  if (!status) return null;
  return (
    <p className={`chip w-fit py-1.5 pl-2 pr-3 text-[0.8rem] ${STATUS_TONES[status.tone] || STATUS_TONES.closed}`}>
      <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
        {status.open ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-50" /> : null}
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-current" />
      </span>
      {status.label}
    </p>
  );
}

function SampleQr() {
  const cells = useMemo(() => sampleQrCells(), []);
  return (
    <svg viewBox="0 0 21 21" className="h-16 w-16 rounded-lg bg-white p-1" shapeRendering="crispEdges" aria-hidden="true">
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--color-text)" />
      ))}
    </svg>
  );
}

/** One service row of the «¿Qué te haces hoy?» card. */
function ServiceRow({ service, onPick, compact = false }) {
  const Icon = serviceIcon(service);
  return (
    <button
      type="button"
      onClick={() => onPick(service)}
      className="group flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.07] px-3 py-2.5 text-left transition hover:-translate-y-px hover:border-white/25 hover:bg-white/[0.14] active:scale-[0.99]"
    >
      <span className="tile-on-deep h-10 w-10 shrink-0" aria-hidden="true">
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 font-semibold leading-snug text-white ${compact ? 'text-sm' : 'text-[0.95rem]'}`} title={service.name}>
          {service.name}
        </span>
        <span className="text-on-deep-2 mt-0.5 flex items-center gap-1 text-xs">
          <Clock aria-hidden="true" className="h-3 w-3" />
          {formatDuration(service.durationMinutes)}
        </span>
      </span>
      <span className="sr-only">: reservar</span>
      <span
        aria-hidden="true"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-white/70 transition group-hover:bg-white group-hover:text-primary-ink"
      >
        <ChevronRight className="h-4 w-4" />
      </span>
    </button>
  );
}

/** Desktop: the quick-pick card sits beside the headline, top-aligned with it, with a sample ticket peeking out. */
function HeroVisual({ settings, onPickService }) {
  const services = settings.services || [];
  const shown = services.slice(0, MENU_LIMIT);
  // The sample ticket shows the shortest service name, so it reads whole.
  const sample = services.reduce((best, s) => (!best || s.name.length < best.length ? s.name : best), '') || 'Manicura';
  return (
    <div className="relative hidden w-full lg:block">
      <div
        aria-hidden="true"
        className="absolute -inset-10 -z-10 rounded-[4rem] bg-[radial-gradient(circle_at_60%_35%,rgb(var(--color-secondary-rgb)/0.8),transparent_65%)] blur-2xl"
      />

      <div className="glass-deep relative p-6 xl:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="tile-on-deep h-11 w-11" aria-hidden="true">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-2xl font-bold leading-tight text-white">¿Qué te haces hoy?</h2>
              <p className="text-on-deep-2 text-sm">Toca un servicio y elige tu hora.</p>
            </div>
          </div>
          {services.length ? (
            <span className="chip shrink-0 bg-white/15 text-white">
              {services.length} {services.length === 1 ? 'servicio' : 'servicios'}
            </span>
          ) : null}
        </div>

        <ul className="mt-5 space-y-2">
          {shown.map((service) => (
            <li key={service.key}>
              <ServiceRow service={service} onPick={onPickService} />
            </li>
          ))}
        </ul>

        {/* Right-aligned: the sample ticket covers the lower-left corner. */}
        <div className="mt-5 flex items-center justify-end gap-5 border-t border-white/10 pt-4 text-sm">
          <span className="flex items-center gap-2 font-medium text-white">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-secondary" />
            Confirmada al instante
          </span>
          <a href="#reservar" className="text-on-deep-2 font-semibold underline-offset-4 hover:text-white hover:underline">
            {services.length > MENU_LIMIT ? 'Ver todos los servicios' : 'Ver calendario'}
          </a>
        </div>
      </div>

      {/* Sample ticket, tucked under the card's lower-left corner. */}
      <div aria-hidden="true" className="glass glass-strong absolute -bottom-10 -left-12 w-56 -rotate-[6deg] p-3.5 shadow-lift xl:-left-16">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrandLogo src={settings.logoUrl} name={settings.businessName} size={24} />
            <span className="text-xs font-semibold text-ink-2">Tu ticket</span>
          </div>
          <span className="chip bg-accent-soft text-accent-ink">Ejemplo</span>
        </div>
        <div className="mt-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-display text-base font-bold leading-tight">{sample}</p>
            <p className="text-xs text-ink-2">Sábado · 10:30 a. m.</p>
            <p className="code-text mt-1.5 font-semibold text-primary-ink">NA84K2</p>
          </div>
          <SampleQr />
        </div>
      </div>
    </div>
  );
}

/** Phones and tablets: the same shortcut as the desktop card. */
function QuickPickStrip({ services, onPickService }) {
  if (!services.length) return null;
  return (
    <div className="glass-deep p-4 sm:p-5 lg:hidden">
      <div className="flex items-center gap-3">
        <span className="tile-on-deep h-10 w-10" aria-hidden="true">
          <Sparkles className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-display text-xl font-bold leading-tight text-white">¿Qué te haces hoy?</h2>
          <p className="text-on-deep-2 text-sm">Toca un servicio y elige tu hora.</p>
        </div>
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {services.slice(0, MENU_LIMIT).map((service) => (
          <li key={service.key} className="min-w-0">
            <ServiceRow service={service} onPick={onPickService} compact />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Hero({ settings, onPickService }) {
  const status = useMemo(() => openStatus(settings), [settings]);
  return (
    <section id="inicio" className="px-4 pb-14 pt-8 sm:px-6 sm:pb-16 sm:pt-12 lg:pb-24 lg:pt-14" aria-labelledby="hero-title">
      <div className="mx-auto grid max-w-6xl items-start gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14">
        <div className="enter">
          <StatusChip status={status} />
          <p className="eyebrow mt-6 flex items-center gap-2">
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            {settings.businessName} · Manicurista
          </p>
          <h1
            id="hero-title"
            className="relative mt-3 text-balance font-display text-[2.6rem] font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-[4.35rem]"
          >
            Arte y color <span className="accent-word">en cada detalle.</span>
            <span aria-hidden="true" className="sparkle sparkle-twinkle absolute -top-3 right-[8%] h-6 w-6 text-accent sm:h-8 sm:w-8" />
            <span aria-hidden="true" className="sparkle sparkle-twinkle absolute -bottom-2 right-[30%] h-3.5 w-3.5 text-secondary [animation-delay:-1.4s] sm:h-4 sm:w-4" />
          </h1>
          <p className="mt-5 font-display text-2xl font-bold italic leading-snug text-primary-ink sm:text-[1.9rem]">
            Tu momento de consentirte comienza aquí.
          </p>
          <p className="mt-3 max-w-xl text-pretty text-base leading-relaxed text-ink-2 sm:text-lg">
            Elige tu servicio, el día y la hora, y en menos de un minuto tendrás tu cita confirmada con tu ticket QR.
          </p>

          <div className="mt-7 flex flex-col gap-3 min-[420px]:flex-row">
            <a href="#reservar" className="btn btn-primary btn-lg">
              <CalendarHeart aria-hidden="true" className="h-5 w-5" />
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

          {/* Three small glass cards: why booking here is easy. */}
          <ul className="mt-8 grid grid-cols-3 gap-2 sm:gap-3">
            {PERKS.map(({ icon: Icon, label, hint }) => (
              <li key={label} className="glass flex flex-col items-center gap-2 p-3 text-center sm:items-start sm:gap-2.5 sm:p-4 sm:text-left">
                <span className="tile h-10 w-10 shrink-0" aria-hidden="true">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold leading-tight text-ink sm:text-sm">{label}</span>
                  <span className="mt-0.5 hidden text-xs leading-snug text-ink-2 sm:block">{hint}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <QuickPickStrip services={settings.services || []} onPickService={onPickService} />
        <HeroVisual settings={settings} onPickService={onPickService} />
      </div>
    </section>
  );
}
