'use client';

// Closing band («close-photo» on «colour-band»: the brand colour) and the «footer-visit» footer.

import { useMemo } from 'react';
import { ContactLinks, HoursList, MAP_URL } from './LandingSections';
import { PHOTO_CREDITS, PHOTOS } from './landing-photos';
import { LOCATION, openStatus, telLink } from './landing-utils';
import { Photo } from './Photo';

export function SiteFooter({ settings }) {
  const year = settings.now?.date ? settings.now.date.slice(0, 4) : '';
  const tel = telLink(settings.phone);
  const status = useMemo(() => openStatus(settings), [settings]);
  return (
    <footer className="footer closing footer--visit ground-brand" aria-labelledby="cierre-h">
      <div className="wrap">
        <div className="grid grid--top closing__cta close--photo">
          <div className="span-6 close-band__text">
            <div>
              <h2 id="cierre-h">¿Lista para consentirte?</h2>
              <p className="t-lead">{status ? status.label : 'Tu próxima cita está a un minuto.'}</p>
            </div>
            <div className="btn-row">
              <a className="btn btn--primary" href="#reservar">
                Agendar mi cita
              </a>
              {tel ? (
                <a className="link close-band__call" href={tel}>
                  Llamar
                </a>
              ) : null}
            </div>
          </div>
          <Photo photo={PHOTOS.natural} ratio={16 / 9} className="span-6 start-7 close__media" sizes="(max-width: 639px) 100vw, 588px" />
        </div>
        <div className="closing__links">
        <div className="grid grid--top">
          <div className="span-6 stack-4">
            <address className="footer__address">
              <a className="link" href={MAP_URL} target="_blank" rel="noopener noreferrer">
                {LOCATION.city}, {LOCATION.region}
                <span className="sr-only"> en el mapa (se abre en otra pestaña)</span>
              </a>
            </address>
            <p className="footer__line">Atención con cita. Escríbeme y te digo cómo llegar.</p>
            <ContactLinks settings={settings} />
          </div>
          <div className="span-6 start-7 stack-4">
            <h3 className="footer__h">Horario</h3>
            <HoursList settings={settings} />
          </div>
        </div>
        <div className="footer__legal">
          <span>
            © {year} {settings.businessName} · Reservas en línea
          </span>
          <details className="credits footer__credits">
            <summary>Fotos de referencia: Wikimedia Commons</summary>
            <p>{PHOTO_CREDITS}</p>
          </details>
        </div>
        </div>
      </div>
    </footer>
  );
}
