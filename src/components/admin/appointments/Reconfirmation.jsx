'use client';

import { CheckCircle2, MessageCircleQuestion, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { apiPatch } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

// 6:00 reconfirmation (server/services/agenda.service.js): what her WhatsApp reply said.
const STATES = {
  confirmed: { label: 'Reconfirmó', tone: 'success' },
  review: { label: 'Por revisar', tone: 'warning' },
  no_reply: { label: 'No respondió', tone: 'warning' },
  cancel: { label: 'Quiere cancelar', tone: 'danger' },
  reschedule: { label: 'Quiere reagendar', tone: 'info' },
};

/** Small chip for lists; nothing when the 6:00 job has not looked at the appointment yet. */
export function ReconfirmationBadge({ reconfirmation, className = '' }) {
  const state = STATES[reconfirmation?.status];
  if (!state) return null;
  return (
    <Badge tone={state.tone} className={className}>
      {state.label}
    </Badge>
  );
}

/** Detail block: her reply, why it needs a look, and «Ya confirmó» after checking her chat. */
export function ReconfirmationPanel({ appointment }) {
  const { handleError } = useAdmin();
  const [value, setValue] = useState(appointment.reconfirmation);
  const [busy, setBusy] = useState(false);
  if (!value?.status) return null;
  const state = STATES[value.status];
  const confirmed = value.status === 'confirmed';

  async function mark(status) {
    setBusy(true);
    try {
      const { reconfirmation } = await apiPatch(`/api/admin/appointments/${appointment.id}/reconfirmation`, { status });
      setValue(reconfirmation);
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Reconfirmación por WhatsApp" className="mt-3 rounded-2xl border border-line/70 bg-surface/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <MessageCircleQuestion aria-hidden="true" className="h-4 w-4 text-accent-ink" />
          Reconfirmación
        </p>
        <Badge tone={state.tone}>{state.label}</Badge>
      </div>
      {value.reason && !confirmed ? <p className="mt-2 text-sm text-ink-2">Motivo: {value.reason}</p> : null}
      {value.reply ? <p className="mt-2 rounded-xl bg-secondary-soft/70 px-3 py-2 text-sm italic text-ink">«{value.reply}»</p> : null}
      {value.by === 'ai' ? <p className="mt-1.5 text-xs text-ink-3">Leído por la IA a las 6:00.</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {confirmed ? (
          <Button variant="secondary" size="sm" icon={RotateCcw} loading={busy} onClick={() => mark('review')}>
            Volver a «por revisar»
          </Button>
        ) : (
          <Button size="sm" icon={CheckCircle2} loading={busy} onClick={() => mark('confirmed')}>
            Ya confirmó
          </Button>
        )}
      </div>
    </section>
  );
}
