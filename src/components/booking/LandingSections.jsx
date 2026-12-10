'use client';

// Landing sections around the booking wizard. Every rule, service and hour shown here comes from the
// settings (editable in /admin/configuracion); only the town comes from the brief (landing-utils).

import { ArrowRight, CalendarCheck, Clock, MessageCircle, Phone, ShieldCheck, Timer, UsersRound } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '@shared/format.js';
import { formatPhone } from '@shared/phone.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { InstagramGlyph } from './InstagramGlyph';
import { instagramHandle, summarizeWorkingHours } from './booking-utils';
import { PHOTOS } from './landing-photos';
import { LOCATION, openStatus, telLink, todayDow } from './landing-utils';
import { Photo } from './Photo';
import { serviceIcon } from './service-visuals';

const MAP_URL = `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${LOCATION.city}, ${LOCATION.region}, Venezuela`)}`;

export function HoursList({ settings }) {
  const hours = useMemo(() => summarizeWorkingHours(settings.workingHours), [settings.workingHours]);
  const dow = todayDow(settings);
  return (
    <dl className="hours-list">
      {hours.map((row) => {
        const isToday = dow !== null && row.key.split('-').map(Number).includes(dow);
        return (
          <div key={row.key} className={`hours-list__row${isToday ? ' is-today' : ''}`}>
            <dt>
              {row.days}
              {isToday ? <span className="hours-list__today">hoy</span> : null}
            </dt>
            <dd>{row.closed ? 'Cerrado' : row.ranges.join(' · ')}</dd>
          </div>
        );
      })}
    </dl>
  );
}

// ---------- Visita: dónde y cuándo (pantalla 2) ----------

export function VisitInfo({ settings }) {
  const status = useMemo(() => openStatus(settings), [settings]);
  return (
    <section className="section" id="visita" data-place="visit" aria-labelledby="visita-h">
      <div className="wrap">
        <h2 id="visita-h">Horario y lugar de las citas</h2>
        <p className="type-moment">
          <a href={MAP_URL} target="_blank" rel="noopener noreferrer">
            {LOCATION.city}
            <span className="sr-only">, {LOCATION.region}, en el mapa (se abre en otra pestaña)</span>
          </a>
        </p>
        <div className="grid grid--top visit-split">
          <div className="span-6 visit">
            <div className="visit__top">
              <h3 className="visit__title">Horario de atención</h3>
              {status ? (
                <span className={`visit__now visit__now--${status.tone}`}>{status.open ? 'Abierto ahora' : 'Cerrado ahora'}</span>
              ) : null}
            </div>
            <HoursList settings={settings} />
            <p className="visit__note">Atención solo con cita: así nadie espera y tu hora es solo tuya.</p>
            <div className="visit__actions">
              {settings.phone ? (
                <a className="btn btn--secondary" href={whatsappLink(settings.phone)} target="_blank" rel="noopener noreferrer">
                  <MessageCircle aria-hidden="true" className="h-4 w-4" />
                  Escribir por WhatsApp
                  <span className="sr-only"> (se abre en otra pestaña)</span>
                </a>
              ) : null}
            </div>
          </div>
          <Photo photo={PHOTOS.visit} ratio={4 / 3} className="span-6 start-7" moment="picture-develops" />
        </div>
      </div>
    </section>
  );
}

// ---------- Servicios ----------

export function Services({ settings, onPickService }) {
  const services = settings.services || [];
  if (!services.length) return null;
  return (
    <section className="section" id="servicios" style={{ '--h': 1 }} aria-labelledby="servicios-h">
      <div className="wrap">
        <div className="section-head--split head-row">
          <h2 id="servicios-h">Servicios de manicura y pedicura</h2>
          <a className="link head-row__link" href="#reservar">
            Ver horas libres
          </a>
        </div>
        <ul className="svc-grid">
          {services.map((service) => {
            const Icon = serviceIcon(service.name);
            return (
              <li key={service.key}>
                <button type="button" className="svc-card" onClick={() => onPickService(service)}>
                  <span className="svc-card__icon" aria-hidden="true">
                    <Icon className="h-6 w-6" />
                  </span>
                  <span className="svc-card__name">{service.name}</span>
                  <span className="svc-card__time">
                    <Clock aria-hidden="true" className="h-4 w-4" />
                    {formatDuration(service.durationMinutes)}
                  </span>
                  <span className="svc-card__go">
                    Reservar este
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="strip">
          <Photo photo={PHOTOS.heroShimmer} ratio={3 / 2} sizes="(max-width: 639px) 100vw, 600px" />
          <Photo photo={PHOTOS.glitter} ratio={3 / 2} sizes="(max-width: 639px) 100vw, 600px" />
          <Photo photo={PHOTOS.silver} ratio={3 / 2} sizes="(max-width: 639px) 100vw, 600px" />
          <Photo photo={PHOTOS.pink} ratio={3 / 2} sizes="(max-width: 639px) 100vw, 600px" />
        </div>
      </div>
    </section>
  );
}

// ---------- Lo que debes saber (tarjetas junto al asistente) ----------

export function GoodToKnow({ settings }) {
  const booking = settings.booking || {};
  const facts = [
    booking.windowDays ? { icon: CalendarCheck, title: `Reserva hasta ${booking.windowDays} días antes`, text: 'La agenda se abre día a día.' } : null,
    booking.minLeadMinutes
      ? { icon: Timer, title: '¿Para hoy? También se puede', text: `Si faltan al menos ${formatDuration(booking.minLeadMinutes)} para tu hora.` }
      : null,
    booking.maxActivePerPhone
      ? { icon: UsersRound, title: `Hasta ${booking.maxActivePerPhone} citas a la vez`, text: 'Por número de teléfono.' }
      : null,
    { icon: ShieldCheck, title: 'Nunca dos citas a la misma hora', text: 'Cuando reservas, esa hora es solo tuya.' },
  ].filter(Boolean);
  return (
    <ul className="fact-grid" aria-label="Lo que debes saber">
      {facts.map(({ icon: Icon, title, text }) => (
        <li key={title} className="fact-card">
          <Icon aria-hidden="true" className="fact-card__icon h-6 w-6" />
          <span className="fact-card__title">{title}</span>
          <span className="fact-card__text">{text}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- Preguntas frecuentes (dentro de «Agenda tu cita») ----------

export function Faq({ settings, onCancelClick }) {
  const windowDays = settings.booking?.windowDays;
  const questions = [
    { q: '¿Tengo que crear una cuenta?', a: 'No. Solo tu nombre y tu teléfono. Con ese número ves, reagendas y cancelas tus citas.' },
    { q: '¿Cómo cambio o cancelo mi cita?', a: 'En «Mis citas» escribe tu teléfono y elige «Reagendar» o «Cancelar», hasta la hora de inicio.' },
    { q: '¿Qué hago con el ticket?', a: 'Guárdalo en tu galería y muéstralo al llegar. También basta tu clave de 6 caracteres.' },
    { q: '¿Puedo reservar para otra persona?', a: 'Sí: escribe su nombre y su teléfono, así el ticket queda a su nombre.' },
    windowDays ? { q: '¿Con cuánta anticipación reservo?', a: `Hasta ${windowDays} días antes. Si no ves tu día, ese día no atiendo o ya no quedan horas.` } : null,
  ].filter(Boolean);

  return (
    <div className="qa" id="preguntas">
      <div className="qa__head">
        <h3 className="qa__title">Preguntas antes de tu cita</h3>
        <button type="button" className="link qa__mine" onClick={onCancelClick}>
          Abrir «Mis citas»
        </button>
      </div>
      <dl className="qa__list">
        {questions.map(({ q, a }) => (
          <div key={q} className="qa__item">
            <dt className="qa__q">{q}</dt>
            <dd className="qa__a">{a}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ---------- Contacto rápido (en el pie) ----------

export function ContactLinks({ settings }) {
  const handle = instagramHandle(settings.instagramUrl);
  const tel = telLink(settings.phone);
  return (
    <ul className="footer-contacts">
      {settings.phone ? (
        <li>
          <a className="link" href={whatsappLink(settings.phone)} target="_blank" rel="noopener noreferrer">
            <MessageCircle aria-hidden="true" className="h-4 w-4" />
            WhatsApp
            <span className="sr-only"> (se abre en otra pestaña)</span>
          </a>
        </li>
      ) : null}
      {tel ? (
        <li>
          <a className="link" href={tel}>
            <Phone aria-hidden="true" className="h-4 w-4" />
            {formatPhone(settings.phone)}
          </a>
        </li>
      ) : null}
      {handle ? (
        <li>
          <a className="link" href={settings.instagramUrl} target="_blank" rel="noopener noreferrer">
            <InstagramGlyph className="h-4 w-4" />
            {handle}
            <span className="sr-only"> en Instagram (se abre en otra pestaña)</span>
          </a>
        </li>
      ) : null}
    </ul>
  );
}

export { MAP_URL };
