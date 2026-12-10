'use client';

/* eslint-disable @next/next/no-img-element */
// Landing header (kit nav, «nav-split» deal: words left, the name in the middle, actions right).
// The kit's system.js opens and closes the phone menu (.nav__toggle / .is-open).

const LINKS = [
  { href: '#servicios', label: 'Servicios' },
  { href: '#visita', label: 'Horario' },
  { href: '#preguntas', label: 'Preguntas' },
];

export function SiteHeader({ settings, onCancelClick }) {
  return (
    <header className="nav nav--split">
      <div className="wrap nav__bar">
        <a className="skip-link" href="#reservar">
          Ir directo a reservar
        </a>
        <a className="nav__logo" href="#inicio" aria-label={`${settings.businessName}, ir al inicio`}>
          <img className="nav__brandlogo" src={settings.logoUrl || '/logo.png'} alt="" width={36} height={36} />
          <span>{settings.businessName}</span>
        </a>
        <nav className="nav__links" aria-label="Secciones">
          {LINKS.map((link) => (
            <div key={link.href} className="nav__item">
              <a className="nav__link" href={link.href}>
                {link.label}
              </a>
            </div>
          ))}
          <div className="nav__item nav__item--phone">
            <button type="button" className="nav__link" onClick={onCancelClick}>
              Mis citas
            </button>
          </div>
        </nav>
        <div className="nav__actions">
          <button type="button" className="btn btn--secondary nav__mine" onClick={onCancelClick} aria-label="Mis citas: reagendar o cancelar">
            Mis citas
          </button>
          <a className="btn btn--primary" href="#reservar">
            Agendar cita
          </a>
        </div>
        <button className="nav__toggle" type="button" aria-expanded="false" aria-label="Menú">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M2 5h14M2 13h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
  );
}
