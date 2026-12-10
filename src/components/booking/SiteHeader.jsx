'use client';

import { CalendarClock, CalendarHeart, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { telLink } from './landing-utils';

// Mobile: three icon-over-label actions (fit a 360 px screen). From sm: regular buttons.
const ACTION =
  'inline-flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[0.68rem] font-semibold transition sm:flex-row sm:gap-2 sm:px-3.5 sm:text-sm';

export function SiteHeader({ settings, onCancelClick }) {
  const tel = telLink(settings.phone);
  // Once the page scrolls, the bar gets a surface so the content passing under it stays legible.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  return (
    <header
      className={`sticky top-0 z-40 border-b px-3 pt-[env(safe-area-inset-top)] min-[400px]:px-4 sm:px-6 transition-[background-color,border-color] duration-300 ${
        scrolled ? 'border-ink/10 bg-bg/85 backdrop-blur-md' : 'border-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 sm:h-[4.5rem]">
        <a href="#inicio" className="flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-xl pr-1" aria-label={`${settings.businessName}, ir al inicio`}>
          <BrandLogo src={settings.logoUrl} name={settings.businessName} size={38} />
          <span className="hidden truncate font-display text-xl font-medium leading-tight text-ink min-[400px]:block">{settings.businessName}</span>
        </a>

        <nav aria-label="Acciones rápidas" className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <a href="#reservar" className={`${ACTION} bg-primary text-primary-on hover:bg-[var(--color-primary-hover)]`}>
            <CalendarHeart aria-hidden="true" className="h-[18px] w-[18px]" />
            Agendar
          </a>
          <button
            type="button"
            onClick={onCancelClick}
            title="Reagendar o cancelar tu cita"
            aria-label="Mis citas: reagendar o cancelar"
            className={`${ACTION} text-primary-ink hover:bg-primary-soft`}
          >
            <CalendarClock aria-hidden="true" className="h-[18px] w-[18px]" />
            Mis citas
          </button>
          {tel ? (
            <a href={tel} className={`${ACTION} text-primary-ink hover:bg-primary-soft`}>
              <Phone aria-hidden="true" className="h-[18px] w-[18px]" />
              Llamar
            </a>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
