'use client';

import { CalendarClock, CalendarHeart, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { telLink } from './landing-utils';

// Mobile: three icon-over-label actions (fit a 360 px screen). From sm: regular pill buttons.
const ACTION =
  'inline-flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 text-[0.68rem] font-semibold transition sm:min-h-[46px] sm:flex-row sm:gap-2 sm:rounded-2xl sm:px-4 sm:text-sm';

export function SiteHeader({ settings, onCancelClick }) {
  const tel = telLink(settings.phone);
  // The bar tightens and lifts once the page scrolls.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  return (
    <header className="sticky top-0 z-40 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6 sm:pt-3">
      <div
        className={`glass glass-strong mx-auto flex items-center justify-between gap-2 rounded-2xl py-1.5 pl-2 pr-1.5 transition-[max-width,box-shadow] duration-300 sm:rounded-3xl sm:pl-3 sm:pr-2 ${
          scrolled ? 'max-w-4xl shadow-lift sm:py-1.5' : 'max-w-6xl sm:py-2'
        }`}
      >
        <a href="#inicio" className="flex min-h-[44px] min-w-0 items-center gap-3 rounded-xl pr-1" aria-label={`${settings.businessName}, ir al inicio`}>
          <span className="rounded-full bg-brand-grad p-[2px] shadow-lift">
            <span className="block rounded-full bg-surface p-[2px]">
              <BrandLogo src={settings.logoUrl} name={settings.businessName} size={40} />
            </span>
          </span>
          <span className="hidden min-w-0 min-[400px]:block">
            <span className="block truncate font-display text-xl font-bold leading-none text-ink">{settings.businessName}</span>
            <span className="mt-1 hidden text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-accent-ink sm:block">Manicurista</span>
          </span>
        </a>

        <nav aria-label="Acciones rápidas" className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <a href="#reservar" className={`${ACTION} bg-brand-grad text-primary-on shadow-lift hover:brightness-110`}>
            <CalendarHeart aria-hidden="true" className="h-[18px] w-[18px]" />
            Agendar
          </a>
          <button
            type="button"
            onClick={onCancelClick}
            title="Reagendar o cancelar tu cita"
            aria-label="Mis citas: reagendar o cancelar"
            className={`${ACTION} text-primary-ink hover:bg-primary-soft sm:bg-primary-soft/70`}
          >
            <CalendarClock aria-hidden="true" className="h-[18px] w-[18px]" />
            Mis citas
          </button>
          {tel ? (
            <a href={tel} className={`${ACTION} text-primary-ink hover:bg-primary-soft sm:bg-primary-soft/70`}>
              <Phone aria-hidden="true" className="h-[18px] w-[18px]" />
              Llamar
            </a>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
