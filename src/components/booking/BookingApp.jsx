'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { loadContact } from '@/lib/saved-contact';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { BookingWizard } from './BookingWizard';
import { CancelModal } from './CancelModal';
import { Hero } from './Hero';
import { Faq, FinalCta, GoodToKnow, QuoteBand, VisitInfo } from './LandingSections';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

function BookingPortal({ settings }) {
  const [cancel, setCancel] = useState({ open: false, phone: '' });
  const [pick, setPick] = useState(null);
  const openCancel = useCallback((phone = '') => setCancel({ open: true, phone: typeof phone === 'string' ? phone : '' }), []);
  const closeCancel = useCallback(() => setCancel((c) => ({ ...c, open: false })), []);
  const openCancelEmpty = useCallback(() => openCancel(''), [openCancel]);

  // Link from the WhatsApp messages (/?citas=1): open «Mis citas» right away (searching with her
  // phone if she booked on this device), then drop the parameter so a reload does not reopen it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('citas')) return;
    openCancel(loadContact()?.clientPhone || '');
    params.delete('citas');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }, [openCancel]);

  const pickService = useCallback((service) => {
    setPick({ service, at: Date.now() });
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('reservar')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }, []);

  return (
    <>
      <a href="#reservar" className="sr-only z-50 rounded-xl bg-primary px-4 py-3 font-semibold text-primary-on focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Ir directo a reservar
      </a>
      <div className="flex min-h-dvh w-full flex-col">
        <SiteHeader settings={settings} onCancelClick={openCancelEmpty} />
        <main id="contenido" className="flex-1">
          <Hero settings={settings} onPickService={pickService} />

          <section id="reservar" className="px-4 py-14 sm:px-6 sm:py-20" aria-labelledby="reservar-title">
            <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)] lg:gap-16">
              <div className="lg:sticky lg:top-28 lg:self-start">
                <h2 id="reservar-title" className="font-display text-[2.1rem] font-medium leading-[1.05] sm:text-[2.75rem]">
                  Agenda tu cita
                </h2>
                <p className="mt-4 max-w-sm text-[1.05rem] leading-relaxed text-ink-2">
                  Cuatro pasos y listo. Solo ves los horarios que están libres de verdad, y no necesitas cuenta: tu teléfono es tu llave.
                </p>
              </div>
              <div className="min-w-0">
                <BookingWizard settings={settings} onOpenCancel={openCancel} pick={pick} />
              </div>
            </div>
          </section>

          <GoodToKnow settings={settings} onCancelClick={openCancelEmpty} />
          <QuoteBand />
          <VisitInfo settings={settings} />
          <Faq settings={settings} />
          <FinalCta settings={settings} />
        </main>
        <SiteFooter settings={settings} />
      </div>
      <CancelModal open={cancel.open} onClose={closeCancel} settings={settings} initialPhone={cancel.phone} />
    </>
  );
}

function SettingsGate() {
  const state = useAsync(
    (signal) =>
      apiGet('/api/settings', null, { signal }).then((r) => {
        if (!r?.settings) throw new ApiError(503, { error: 'No pudimos cargar la información de la agenda. Intenta de nuevo.' });
        return r.settings;
      }),
    [],
  );

  if (state.data) return <BookingPortal settings={state.data} />;

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="panel w-full max-w-md p-6">
        {state.error ? (
          <ErrorState error={state.error} onRetry={() => state.reload()} className="py-6" />
        ) : (
          <LoadingState label="Preparando la agenda…" />
        )}
      </div>
    </div>
  );
}

/** Public booking portal. Uses the server-rendered settings, or fetches them if those failed. */
export function BookingApp({ initialSettings }) {
  if (initialSettings) return <BookingPortal settings={initialSettings} />;
  return <SettingsGate />;
}
