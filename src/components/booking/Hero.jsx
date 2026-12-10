'use client';

import { ArrowRight, Clock } from 'lucide-react';
import { useMemo } from 'react';
import { formatDuration } from '@shared/format.js';
import { PHOTOS } from './landing-photos';
import { LOCATION, openStatus } from './landing-utils';
import { Photo } from './Photo';
import { serviceIcon } from './service-visuals';

// The quick-pick shows up to this many services; the rest are one tap away in the agenda.
const MENU_LIMIT = 6;

function StatusLine({ status }) {
  if (!status) return null;
  return (
    <p className="hero-status">
      <span className={`hero-status__dot hero-status__dot--${status.tone}`} aria-hidden="true" />
      {status.label}
    </p>
  );
}

/** «¿Qué te haces hoy?»: every row starts a booking with that service (wizard step 2). */
function QuickPick({ services, onPickService }) {
  if (!services.length) return null;
  const shown = services.slice(0, MENU_LIMIT);
  const more = services.length - shown.length;
  return (
    <div className="pick">
      <div className="pick__head">
        <p id="pick-title" className="pick__title">¿Qué te haces hoy?</p>
        <p className="pick__sub">Toca un servicio y elige tu hora.</p>
      </div>
      <ul className="pick__list" aria-labelledby="pick-title">
        {shown.map((service) => {
          const Icon = serviceIcon(service.name);
          return (
            <li key={service.key}>
              <button type="button" className="pick__row" onClick={() => onPickService(service)}>
                <span className="pick__icon" aria-hidden="true">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="pick__name">{service.name}</span>
                <span className="pick__time">
                  <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                  {formatDuration(service.durationMinutes)}
                </span>
                <span className="sr-only">: reservar</span>
                <ArrowRight aria-hidden="true" className="pick__arrow h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ul>
      {more > 0 ? (
        <a href="#reservar" className="pick__more link">
          y {more} {more === 1 ? 'servicio más' : 'servicios más'} en la agenda
        </a>
      ) : null}
    </div>
  );
}

export function Hero({ settings, onPickService }) {
  const status = useMemo(() => openStatus(settings), [settings]);
  return (
    <section id="inicio" className="hero hero--nails" data-enter aria-labelledby="hero-title">
      <div className="wrap">
        <div className="hero-band">
          <Photo photo={PHOTOS.heroLead} ratio={2} eager sizes="(max-width: 639px) 50vw, 34vw" />
          <Photo photo={PHOTOS.heroLilac} ratio={2} eager sizes="(max-width: 639px) 50vw, 34vw" />
          <Photo photo={PHOTOS.french} ratio={2} eager sizes="34vw" className="hero-band__third" />
        </div>
        <div className="hero-text grid grid--top hero-nails__grid">
          <div className="span-6 hero-nails__text">
            <StatusLine status={status} />
            <h1 id="hero-title" className="hero-nails__h1">
              Uñas con arte en {LOCATION.city}
            </h1>
            <p className="hero__lead hero-nails__lead">
              Manicura, pedicura y diseños pintados a mano, con cita. Elige servicio, día y hora, y recibe tu ticket QR en un minuto.
            </p>
            <div className="btn-row">
              <a href="#reservar" className="btn btn--primary">
                Agendar mi cita
                <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
                  <path className="m-arrow__stem" d="M1 6h8" />
                  <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
                </svg>
              </a>
            </div>
          </div>
          <div className="span-6 start-7">
            <QuickPick services={settings.services || []} onPickService={onPickService} />
          </div>
        </div>
      </div>
    </section>
  );
}
