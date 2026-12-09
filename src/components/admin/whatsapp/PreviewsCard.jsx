'use client';

import { Eye } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatTime } from '@shared/format.js';
import {
  SAMPLE_APPOINTMENT,
  cancelledMessage,
  confirmationMessage,
  humanizeMinutes,
  reminderMessage,
  rescheduledMessage,
} from '@shared/whatsapp-messages.js';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Badge } from '@/components/ui/Badge';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { Segmented } from '@/components/ui/Controls';
import { ChatBubble } from './WhatsAppText';

const TABS = [
  { value: 'confirmation', label: 'Confirmación' },
  { value: 'reminder', label: 'Recordatorio' },
  { value: 'rescheduled', label: 'Reagendada' },
  { value: 'cancelled', label: 'Cancelada' },
];

const ACTORS = [
  { value: 'client', label: 'La clienta' },
  { value: 'admin', label: 'El salón' },
];

/** Hour shown on the bubble: about when each message would go out for the sample appointment. */
function bubbleTime(kind, minutesBefore) {
  if (kind !== 'reminder') return formatTime('11:24');
  const [h, m] = SAMPLE_APPOINTMENT.timeSlot.split(':').map(Number);
  const at = Math.max(0, h * 60 + m - minutesBefore);
  return formatTime(`${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`);
}

/** The four messages a client can receive, built with the same functions the server sends. */
export function PreviewsCard({ businessName, logoUrl, prefs, delay, className = '' }) {
  const [kind, setKind] = useState('confirmation');
  const [actor, setActor] = useState('client');
  // The real link of this site (the server uses its own APP_URL; same page).
  const [appUrl, setAppUrl] = useState('');
  useEffect(() => setAppUrl(window.location.origin), []);

  const text = useMemo(() => {
    const appointment = { ...SAMPLE_APPOINTMENT, rescheduledBy: actor, cancelledBy: actor };
    const base = { businessName, appointment, appUrl, prefs };
    if (kind === 'reminder') {
      return reminderMessage({ businessName, appointment, today: SAMPLE_APPOINTMENT.date, minutesLeft: prefs.reminderMinutes });
    }
    if (kind === 'rescheduled') return rescheduledMessage(base);
    if (kind === 'cancelled') return cancelledMessage(base);
    return confirmationMessage(base);
  }, [kind, actor, businessName, appUrl, prefs]);

  const enabled =
    prefs.whatsappEnabled &&
    (kind === 'confirmation' ? prefs.confirmations : kind === 'reminder' ? prefs.reminders : prefs.changes);
  const when = {
    confirmation: 'Sale apenas se agenda la cita, en la página o desde el panel.',
    reminder: `Sale ${humanizeMinutes(prefs.reminderMinutes)} antes de la cita.`,
    rescheduled: 'Sale cuando la cita cambia de día u hora.',
    cancelled: 'Sale cuando la cita se cancela.',
  }[kind];
  const changeKind = kind === 'rescheduled' || kind === 'cancelled';

  return (
    <ConfigCard
      id="vista-previa"
      icon={Eye}
      title="Así le llegan"
      description="Vista previa con una cita de ejemplo y el nombre de tu negocio."
      delay={delay}
      className={className}
    >
      <Segmented options={TABS} value={kind} onChange={setKind} ariaLabel="Mensaje a mostrar" />

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone={enabled ? 'success' : 'neutral'}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          {enabled ? 'Se envía' : 'Apagado'}
        </Badge>
        <p className="min-w-0 flex-1 text-sm text-ink-2">{when}</p>
      </div>

      {changeKind ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Lo hizo</p>
          <Segmented options={ACTORS} value={actor} onChange={setActor} ariaLabel="Quién hizo el cambio" className="!p-0.5" />
        </div>
      ) : null}

      <figure className="mt-4 overflow-hidden rounded-2xl shadow-glass" aria-label={`Vista previa: ${TABS.find((t) => t.value === kind)?.label}`}>
        <div className="flex items-center gap-2.5 bg-[#008069] px-3 py-2.5 text-white">
          <BrandLogo src={logoUrl} name={businessName} size={34} className="!ring-white/40" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">{businessName}</p>
            <p className="text-xs text-white/90">en línea</p>
          </div>
        </div>
        <ChatBubble text={text} time={bubbleTime(kind, prefs.reminderMinutes)} side="in" className="!rounded-none" />
      </figure>
    </ConfigCard>
  );
}
