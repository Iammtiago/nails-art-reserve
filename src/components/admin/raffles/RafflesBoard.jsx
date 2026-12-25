'use client';

import { CalendarRange, Gift, Plus, Ticket, Trophy, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { RAFFLE_PHASE_LABELS } from '@shared/raffle.js';
import { apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { staggerDelay } from '@/components/admin/clients/clientUtils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { RaffleDetailModal } from './RaffleDetailModal';
import { RaffleFormModal } from './RaffleFormModal';
import { activeWinners, participantsLabel, PHASE_TONES, rangeLabel } from './raffleUtils';

// What needs the salon first: ready to draw, running, scheduled, and the finished ones at the end.
const PHASE_ORDER = { ready: 0, open: 1, scheduled: 2, drawn: 3, cancelled: 4 };

function RaffleTile({ raffle, index, onOpen }) {
  const winners = activeWinners(raffle);
  const pendingPrizes = winners.filter((w) => !w.deliveredAt).length;
  return (
    <li className="enter min-w-0" style={staggerDelay(index)}>
      <button type="button" onClick={() => onOpen(raffle)} className={`glass flex h-full w-full flex-col items-start gap-3 p-4 text-left transition hover:shadow-lift ${raffle.status === 'cancelled' ? 'opacity-75' : ''}`}>
        <span className="flex w-full flex-wrap items-center justify-between gap-2">
          <Badge tone={PHASE_TONES[raffle.phase]}>{RAFFLE_PHASE_LABELS[raffle.phase]}</Badge>
          {pendingPrizes ? <Badge tone="warning">Por entregar</Badge> : null}
        </span>
        <span className="line-clamp-2 font-display text-xl font-semibold leading-tight text-ink">{raffle.title}</span>
        <span className="w-full space-y-1.5 text-sm text-ink-2">
          <span className="flex items-start gap-2">
            <Gift aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" />
            <span className="line-clamp-2 font-semibold text-ink">{raffle.prize}</span>
          </span>
          <span className="flex items-center gap-2">
            <CalendarRange aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-ink" />
            {rangeLabel(raffle)}
          </span>
          <span className="flex items-center gap-2">
            <Users aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-ink" />
            {participantsLabel(raffle)}
          </span>
          {winners.length ? (
            <span className="flex items-start gap-2 text-ink">
              <Trophy aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" />
              <span className="line-clamp-2 font-semibold">{winners.map((w) => w.name).join(', ')}</span>
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Every raffle of the salon, with the one to create, edit or draw. */
export function RafflesBoard() {
  const { settings, handleError } = useAdmin();
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;
  // form: null (closed) | { raffle: null } (new) | { raffle } (editing).
  const [form, setForm] = useState(null);
  const [viewing, setViewing] = useState(null);
  const state = useAsync((signal) => apiGet('/api/admin/raffles', null, { signal }), []);
  const { data, error } = state;
  const refresh = () => state.reload({ silent: true });

  useEffect(() => {
    if (error) handleErrorRef.current(error);
  }, [error]);

  const create = (
    <Button icon={Plus} onClick={() => setForm({ raffle: null })} disabled={!data}>
      Nuevo sorteo
    </Button>
  );

  let body;
  if (error && !data) {
    body = (
      <div className="glass enter">
        <ErrorState error={error} onRetry={() => state.reload()} />
      </div>
    );
  } else if (!data) {
    body = (
      <div className="glass enter">
        <LoadingState label="Cargando sorteos…" />
      </div>
    );
  } else if (!data.items.length) {
    body = (
      <div className="glass enter">
        <EmptyState icon={Ticket} title="Aún no hay sorteos" description="Ponle nombre, premio y fechas. Las clientas atendidas en esos días participan solas." action={create} />
      </div>
    );
  } else {
    const items = [...data.items].sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]);
    body = (
      <>
        <div className="enter mb-4 flex justify-end">{create}</div>
        <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {items.map((raffle, i) => (
            <RaffleTile key={raffle.id} raffle={raffle} index={i} onOpen={(r) => setViewing(r.id)} />
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      {body}
      {/* One dialog at a time: the detail steps aside while its raffle is edited. */}
      <RaffleDetailModal key={viewing} raffleId={form ? null : viewing} onClose={() => setViewing(null)} onChanged={refresh} onEdit={(raffle) => setForm({ raffle })} />
      <RaffleFormModal
        open={Boolean(form)}
        raffle={form?.raffle}
        today={data?.today || settings?.now?.date || ''}
        onClose={() => setForm(null)}
        onSaved={(saved) => {
          setForm(null);
          setViewing(saved.raffle.id);
          refresh();
        }}
      />
    </>
  );
}
