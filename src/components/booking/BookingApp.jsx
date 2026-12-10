'use client';

import { CalendarDays, Sparkles, TicketCheck, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { loadContact } from '@/lib/saved-contact';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { BookingWizard } from './BookingWizard';
import { CancelModal } from './CancelModal';
import { Hero } from './Hero';
import { Faq, GoodToKnow, Services, VisitInfo } from './LandingSections';
import { PHOTOS } from './landing-photos';
import { Photo } from './Photo';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

const STEPS = [
  { icon: Sparkles, title: 'Servicio', text: 'Lo que te quieres hacer.' },
  { icon: CalendarDays, title: 'Día y hora', text: 'Solo ves horas libres.' },
  { icon: UserRound, title: 'Tus datos', text: 'Nombre y teléfono, sin cuenta.' },
  { icon: TicketCheck, title: 'Ticket QR', text: 'Muéstralo al llegar.' },
];

function BookingSection({ settings, onOpenCancel, onCancelClick, pick }) {
  const [step, setStep] = useState(1);
  return (
    <section className="section" id="reservar" style={{ '--h': 2 }} aria-labelledby="reservar-h">
      <div className="wrap">
        <div className="section-head--split head-row">
          <h2 id="reservar-h">Agenda tu cita en cuatro pasos</h2>
          <p className="head-row__note">Tu teléfono es tu llave: con él ves, cambias o cancelas.</p>
        </div>
        <ol className="step-grid" aria-label="Pasos de la reserva">
          {STEPS.map(({ icon: Icon, title, text }, index) => {
            const n = index + 1;
            const state = n === step ? 'current' : n < step ? 'done' : 'next';
            return (
              <li key={title} className={`step-card step-card--${state}`} aria-current={n === step ? 'step' : undefined}>
                <span className="step-card__num">{n}</span>
                <Icon aria-hidden="true" className="step-card__icon h-5 w-5" />
                <span className="step-card__title">{title}</span>
                <span className="step-card__text">{text}</span>
              </li>
            );
          })}
        </ol>
        <div className="grid grid--top booking-row">
          <div className="span-6 booking-row__wizard">
            <BookingWizard settings={settings} onOpenCancel={onOpenCancel} pick={pick} onStepChange={setStep} hideStepper />
          </div>
          <div className="span-6 start-7 booking-row__side">
            <Photo photo={PHOTOS.brush} ratio={16 / 9} className="booking-row__photo" sizes="(max-width: 1023px) 100vw, 588px" />
            <GoodToKnow settings={settings} />
          </div>
        </div>
        <Faq settings={settings} onCancelClick={onCancelClick} />
      </div>
    </section>
  );
}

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

  // Direct children of <body> (the kit's phone action bar must be `body > nav.actionbar`).
  return (
    <>
      <SiteHeader settings={settings} onCancelClick={openCancelEmpty} />
      <main id="contenido" className="landing">
        <Hero settings={settings} onPickService={pickService} />
        <VisitInfo settings={settings} />
        <Services settings={settings} onPickService={pickService} />
        <BookingSection settings={settings} onOpenCancel={openCancel} onCancelClick={openCancelEmpty} pick={pick} />
      </main>
      <SiteFooter settings={settings} />
      <nav className="actionbar" aria-label="Acciones rápidas">
        <a className="btn btn--primary" href="#reservar">
          Agendar mi cita
        </a>
      </nav>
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
