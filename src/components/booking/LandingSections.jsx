'use client';

// Sections under the booking wizard. Every rule and number shown here comes from the
// salon settings (editable in /admin/configuracion); nothing about the business is hard-coded.

import { ArrowRight, CalendarX2, MessageCircle, Phone, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '@shared/format.js';
import { formatPhone } from '@shared/phone.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { InstagramGlyph } from './InstagramGlyph';
import { instagramHandle, summarizeWorkingHours } from './booking-utils';
import { openStatus, telLink, todayDow } from './landing-utils';

function SectionHeading({ title, description, id, className = '' }) {
  return (
    <div className={`max-w-xl ${className}`}>
      <h2 id={id} className="text-balance font-display text-[2.1rem] font-medium leading-[1.05] sm:text-[2.75rem]">
        {title}
      </h2>
      {description ? <p className="mt-4 text-pretty text-[1.05rem] leading-relaxed text-ink-2">{description}</p> : null}
    </div>
  );
}

// ---------- Lo que debes saber ----------

export function GoodToKnow({ settings, onCancelClick }) {
  const booking = settings.booking || {};
  const items = [
    booking.windowDays ? { title: `Reserva hasta ${booking.windowDays} días antes`, text: 'Planea tu cita con calma: la agenda se abre día a día.' } : null,
    booking.minLeadMinutes
      ? { title: '¿Para hoy? También se puede', text: `Siempre que falten al menos ${formatDuration(booking.minLeadMinutes)} para la hora que elijas.` }
      : null,
    booking.maxActivePerPhone
      ? { title: `Hasta ${booking.maxActivePerPhone} citas a la vez`, text: 'Por cada número de teléfono, para que la agenda alcance para todas.' }
      : null,
    { title: '¿No puedes venir? Avísanos', text: 'Con tu teléfono puedes reagendar o cancelar hasta la hora de tu cita; el espacio queda libre para otra clienta.', action: true },
  ].filter(Boolean);

  return (
    <section className="px-4 py-20 sm:px-6 sm:py-28" aria-labelledby="debes-saber">
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-20">
        <div>
          <SectionHeading id="debes-saber" title="Lo que debes saber" description="Reglas claras para que tu tiempo, y el de las demás, valga oro." />
          <p className="mt-10 max-w-md text-balance font-display text-[1.7rem] font-medium leading-snug text-primary-ink">Nunca dos citas a la misma hora.</p>
          <p className="mt-2 max-w-md text-pretty leading-relaxed text-ink-2">Cuando reservas, ese horario es solo tuyo: nadie más puede tomarlo.</p>
        </div>
        <dl className="grid gap-x-10 sm:grid-cols-2">
          {items.map(({ title, text, action }) => (
            <div key={title} className="flex flex-col border-t border-ink/15 pb-8 pt-5">
              <dt className="text-[1.05rem] font-semibold text-ink">{title}</dt>
              <dd className="mt-1.5 flex flex-1 flex-col items-start text-pretty leading-relaxed text-ink-2">
                {text}
                {action ? (
                  <button type="button" onClick={onCancelClick} className="btn btn-secondary btn-sm mt-4">
                    <CalendarX2 aria-hidden="true" className="h-4 w-4" />
                    Reagendar o cancelar
                  </button>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// ---------- Frase ----------

export function QuoteBand() {
  return (
    <section className="px-4 py-10 sm:px-6 sm:py-16" aria-label="Frase destacada">
      <figure className="mx-auto max-w-4xl border-y border-ink/15 py-12 text-center sm:py-16">
        <blockquote className="text-balance font-display text-[2rem] font-medium italic leading-[1.12] text-ink sm:text-[3.25rem]">
          Tus manos hablan por ti antes que tú. Haz que digan algo bonito.
        </blockquote>
        <figcaption className="mt-6 text-[0.95rem] text-ink-2">Consiéntete, te lo mereces.</figcaption>
      </figure>
    </section>
  );
}

// ---------- Horario y contacto ----------

function ContactRow({ href, external = false, icon: Icon, title, detail }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="group flex min-h-[64px] items-center gap-4 border-b border-ink/10 py-3 text-ink transition hover:text-primary-ink"
    >
      <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-primary-ink" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold leading-tight">{title}</span>
        <span className="block truncate text-sm text-ink-2">{detail}</span>
      </span>
      <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 opacity-40 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
      {external ? <span className="sr-only"> (se abre en otra pestaña)</span> : null}
    </a>
  );
}

export function VisitInfo({ settings }) {
  const hours = useMemo(() => summarizeWorkingHours(settings.workingHours), [settings.workingHours]);
  const status = useMemo(() => openStatus(settings), [settings]);
  const dow = todayDow(settings);
  const handle = instagramHandle(settings.instagramUrl);
  const tel = telLink(settings.phone);

  return (
    <section className="px-4 py-20 sm:px-6 sm:py-28" aria-labelledby="horario">
      <div className="mx-auto grid max-w-6xl gap-16 lg:grid-cols-2 lg:gap-20 [&>*]:min-w-0">
        <div>
          <SectionHeading id="horario" title="Cuándo atendemos" />
          {status ? (
            <p className="mt-4 flex items-center gap-2 text-sm text-ink-2">
              <span className={`h-2 w-2 rounded-full ${status.open ? 'bg-success' : 'bg-ink-3'}`} aria-hidden="true" />
              {status.open ? 'Abierto ahora' : 'Cerrado ahora'}
            </p>
          ) : null}
          <dl className="mt-8 border-t border-ink/15">
            {hours.map((row) => {
              const isToday = dow !== null && row.key.split('-').map(Number).includes(dow);
              return (
                <div key={row.key} className="flex items-baseline justify-between gap-4 border-b border-ink/10 py-3.5">
                  <dt className={`flex shrink-0 items-baseline gap-2 text-ink ${isToday ? 'font-semibold' : ''}`}>
                    {row.days}
                    {isToday ? <span className="font-display text-[0.95rem] font-medium italic text-accent-ink">hoy</span> : null}
                  </dt>
                  <dd className="text-right text-[0.95rem] tabular-nums text-ink-2">
                    {row.closed ? (
                      <span className="text-ink-3">Cerrado</span>
                    ) : (
                      row.ranges.map((range, index) => (
                        <span key={range} className="block min-[360px]:whitespace-nowrap sm:inline">
                          {index > 0 ? <span className="hidden sm:inline"> · </span> : null}
                          {range}
                        </span>
                      ))
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>

        <div>
          <SectionHeading title="¿Dudas? Escríbenos" description="Escríbenos por WhatsApp o llámanos en horario de atención." />
          <div className="mt-8">
            {settings.phone ? (
              <a
                href={whatsappLink(settings.phone)}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex min-h-[64px] items-center gap-4 rounded-2xl bg-[#1A7F4B] px-5 py-3 text-white transition-colors hover:bg-[#166B40]"
              >
                <MessageCircle aria-hidden="true" className="h-5 w-5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-tight">Escribir por WhatsApp</span>
                  <span className="block truncate text-sm text-white">{formatPhone(settings.phone)}</span>
                </span>
                <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 opacity-70 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
                <span className="sr-only"> (se abre en otra pestaña)</span>
              </a>
            ) : null}
            <div className="mt-2">
              {tel ? <ContactRow href={tel} icon={Phone} title="Llamar ahora" detail={formatPhone(settings.phone)} /> : null}
              {handle ? <ContactRow href={settings.instagramUrl} external icon={InstagramGlyph} title="Mira nuestros diseños" detail={`${handle} en Instagram`} /> : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- Preguntas frecuentes ----------

export function Faq({ settings }) {
  const windowDays = settings.booking?.windowDays;
  const questions = [
    { q: '¿Tengo que crear una cuenta?', a: 'No. Solo tu nombre y tu número de teléfono. Con ese mismo número puedes ver, reagendar y cancelar tus citas.' },
    { q: '¿Cómo cambio o cancelo mi cita?', a: 'Toca «Mis citas» arriba, escribe tu teléfono y elige la cita: «Reagendar» para cambiar el día o la hora, o «Cancelar». Puedes hacerlo hasta la hora de inicio; tu ticket y tu clave siguen sirviendo.' },
    { q: '¿Qué hago con el ticket?', a: 'Guárdalo en tu galería con el botón del ticket y muéstralo al llegar. Si no lo tienes a mano, basta con tu clave de 6 caracteres.' },
    { q: '¿Puedo reservar para otra persona?', a: 'Sí: escribe su nombre y su teléfono, así el ticket y la cancelación quedan a su nombre.' },
    windowDays ? { q: '¿Con cuánta anticipación puedo reservar?', a: `Hasta ${windowDays} días antes. Si no ves tu día, es porque ese día no atendemos o ya no quedan horarios.` } : null,
  ].filter(Boolean);

  return (
    <section className="px-4 py-20 sm:px-6 sm:py-28" aria-labelledby="preguntas">
      <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-20">
        <SectionHeading id="preguntas" title="Todo claro antes de venir" className="lg:sticky lg:top-28 lg:self-start" />
        <div className="border-t border-ink/15">
          {questions.map(({ q, a }) => (
            <details key={q} className="group border-b border-ink/15 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-6 py-4 text-[1.05rem] font-semibold text-ink transition hover:text-primary-ink">
                {q}
                <Plus aria-hidden="true" className="h-5 w-5 shrink-0 text-primary-ink transition-transform duration-300 group-open:rotate-45" />
              </summary>
              <p className="max-w-[62ch] pb-6 leading-relaxed text-ink-2">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------- Llamado final ----------

export function FinalCta({ settings }) {
  const tel = telLink(settings.phone);
  return (
    <section className="band mt-8 px-4 pb-14 pt-20 sm:px-6 sm:pb-20 sm:pt-28" aria-labelledby="cta-final">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h2 id="cta-final" className="text-balance font-display text-[2.4rem] font-medium leading-[1.02] sm:text-[3.75rem]">
            ¿Lista para consentirte?
          </h2>
          <p className="on-band-2 mt-5 max-w-lg text-lg leading-relaxed">Tu próxima cita está a un minuto. Elige tu hora antes de que alguien más la tome.</p>
        </div>
        <div className="flex shrink-0 flex-col gap-3 min-[420px]:flex-row">
          <a href="#reservar" className="btn btn-inverse btn-lg">
            Agendar mi cita
          </a>
          {tel ? (
            <a href={tel} className="btn btn-outline-inverse btn-lg">
              <Phone aria-hidden="true" className="h-5 w-5" />
              Llamar
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
