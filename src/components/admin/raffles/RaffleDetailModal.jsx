'use client';

import { CalendarRange, CircleX, Gift, Pencil, Shuffle, Ticket, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { formatDateLong, pluralize } from '@shared/format.js';
import { RAFFLE_PHASE_LABELS } from '@shared/raffle.js';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { SuperDeleteButton } from '@/components/admin/SuperMode';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { AddParticipant } from './AddParticipant';
import { DrawStage } from './DrawStage';
import { activeWinners, ENTRY_MODE_LABELS, participantsLabel, PHASE_TONES, rangeLabel } from './raffleUtils';
import { Winners } from './Winners';

const SHOWN_AT_FIRST = 30;

function Participants({ data, busy, onRemove, onRestore }) {
  const [all, setAll] = useState(false);
  const { raffle, entries, excluded } = data;
  const open = raffle.status === 'open';
  const shown = all ? entries : entries.slice(0, SHOWN_AT_FIRST);
  if (!entries.length && !excluded.length) {
    return (
      <p className="mt-2 rounded-xl bg-primary-soft/50 px-3 py-4 text-center text-sm text-ink-2">
        {open ? 'Todavía nadie participa. Se suman solas al marcar «Asistió» en esas fechas.' : 'Nadie participó.'}
      </p>
    );
  }
  return (
    <>
      <ul className="mt-1 divide-y divide-line/60">
        {shown.map((e) => (
          <li key={e.clientId} className="flex min-h-[48px] items-center gap-3 py-1.5">
            <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
              {e.name}
              {e.added ? <span className="ml-1.5 text-xs font-normal text-ink-3">agregada a mano</span> : null}
            </p>
            <span className="shrink-0 text-xs font-semibold tabular-nums text-ink-2">{pluralize(e.chances, 'oportunidad', 'oportunidades')}</span>
            {open ? <IconButton icon={UserMinus} label={`Quitar a ${e.name} del sorteo`} disabled={Boolean(busy)} onClick={() => onRemove(e)} /> : null}
          </li>
        ))}
      </ul>
      {entries.length > shown.length ? (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)} className="mt-1">
          Ver las {entries.length}
        </Button>
      ) : null}
      {excluded.length ? (
        <div className="mt-3">
          <p className="text-xs font-semibold text-ink-3">Fuera del sorteo</p>
          <ul>
            {excluded.map((e) => (
              <li key={e.clientId} className="flex min-h-[44px] items-center gap-3">
                <p className="min-w-0 flex-1 truncate text-sm text-ink-3">{e.name}</p>
                <Button variant="ghost" size="sm" disabled={Boolean(busy)} loading={busy === e.clientId} onClick={() => onRestore(e)} aria-label={`Volver a incluir a ${e.name}`}>
                  Incluir
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

/** One raffle: who takes part, the draw and its winners. */
export function RaffleDetailModal({ raffleId, onClose, onChanged, onEdit }) {
  const { settings, handleError } = useAdmin();
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');
  const [stage, setStage] = useState(null);
  const state = useAsync((signal) => (raffleId ? apiGet(`/api/admin/raffles/${raffleId}`, null, { signal }) : Promise.resolve(null)), [raffleId]);
  if (!raffleId) return null;
  const data = state.data?.raffle?.id === raffleId ? state.data : null;
  const raffle = data?.raffle;
  const base = `/api/admin/raffles/${raffleId}`;

  /** Runs one change and shows what the server answered. Returns the new detail, or null. */
  async function run(key, request, message) {
    setBusy(key);
    try {
      const next = await request();
      state.setData(next);
      onChanged?.();
      if (message) toast.success(message);
      return next;
    } catch (error) {
      handleError(error);
      if (error instanceof ApiError && [404, 409, 422].includes(error.status)) {
        state.reload({ silent: true });
        onChanged?.();
      }
      return null;
    } finally {
      setBusy('');
    }
  }

  // The list itself shows these two changes: no toast over the footer.
  const add = (client, id = client.id) => run(id, () => apiPost(`${base}/entries`, { clientId: id }));
  const remove = (entry) => run(entry.clientId, () => apiDelete(`${base}/entries/${entry.clientId}`));

  async function draw() {
    const early = raffle.phase === 'open';
    const ok = await confirm({
      title: early ? '¿Sortear antes de tiempo?' : '¿Hacer el sorteo ahora?',
      message: `${early ? `Termina el ${formatDateLong(raffle.endDate).toLowerCase()}: quienes vengan después ya no participan. ` : ''}Se ${raffle.winnersCount === 1 ? 'elige 1 ganadora' : `eligen ${raffle.winnersCount} ganadoras`} entre ${pluralize(raffle.participants, 'participante', 'participantes')}. Solo se hace una vez.`,
      confirmLabel: 'Sortear',
    });
    if (!ok) return;
    const next = await run('draw', () => apiPost(`${base}/draw`, { early }));
    if (next) setStage({ names: next.entries.map((e) => e.name), winners: activeWinners(next.raffle) });
  }

  async function cancel() {
    const ok = await confirm({ title: '¿Cancelar este sorteo?', message: 'Queda en la lista como cancelado y ya no se puede sortear.', confirmLabel: 'Cancelar sorteo', tone: 'danger' });
    if (ok) await run('cancel', () => apiPost(`${base}/cancel`), 'Sorteo cancelado.');
  }

  const isOpen = raffle?.status === 'open';
  const enough = raffle ? raffle.participants >= raffle.winnersCount : false;
  let body;
  if (stage) {
    body = <DrawStage {...stage} onDone={() => setStage(null)} />;
  } else if (data) {
    body = (
      <div className="space-y-5">
        <div className="space-y-2 rounded-2xl bg-surface/70 p-4 text-sm text-ink-2">
          <p className="flex items-start gap-2">
            <Gift aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" />
            <span className="font-semibold text-ink">{raffle.prize}</span>
          </p>
          <p className="flex items-center gap-2">
            <CalendarRange aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-ink" />
            {rangeLabel(raffle)}
          </p>
          <p className="flex items-center gap-2">
            <Ticket aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-ink" />
            {ENTRY_MODE_LABELS[raffle.entryMode]} · {pluralize(raffle.winnersCount, 'ganadora', 'ganadoras')}
          </p>
        </div>

        {raffle.status === 'drawn' ? (
          <Winners
            raffle={raffle}
            businessName={settings?.businessName || 'Nails Art'}
            timezone={settings?.timezone}
            busy={busy}
            onDelivered={(w, delivered) => run(`delivered:${w.clientId}`, () => apiPatch(`${base}/winners/${w.clientId}`, { delivered }), delivered ? 'Premio entregado.' : 'Marcado como pendiente.')}
            onReplace={async (w, reason) => {
              const next = await run(`replace:${w.clientId}`, () => apiPost(`${base}/winners/${w.clientId}/replace`, { reason }));
              if (next) setStage({ names: next.entries.map((e) => e.name), winners: activeWinners(next.raffle).filter((n) => n.position === w.position) });
            }}
          />
        ) : null}

        <section aria-labelledby="participantes">
          <div className="flex items-center justify-between gap-3">
            <h3 id="participantes" className="font-sans text-sm font-semibold text-ink">
              {participantsLabel(raffle)}
            </h3>
            {isOpen && !adding ? (
              <Button variant="soft" size="sm" icon={UserPlus} onClick={() => setAdding(true)}>
                Agregar
              </Button>
            ) : null}
          </div>
          {isOpen && adding ? <AddParticipant entries={data.entries} busy={busy} onAdd={add} onClose={() => setAdding(false)} /> : null}
          <Participants data={data} busy={busy} onRemove={remove} onRestore={(e) => add(e, e.clientId)} />
        </section>

        <div className="flex flex-wrap gap-2 empty:hidden">
          {isOpen ? (
            <Button variant="ghost" size="sm" icon={CircleX} className="text-danger hover:bg-danger-soft" loading={busy === 'cancel'} disabled={Boolean(busy)} onClick={cancel}>
              Cancelar sorteo
            </Button>
          ) : null}
          <SuperDeleteButton
            entity="raffle"
            item={raffle}
            onDeleted={() => {
              onChanged?.();
              onClose();
            }}
          />
        </div>
      </div>
    );
  } else if (state.error) {
    body = <ErrorState error={state.error} onRetry={() => state.reload()} />;
  } else {
    body = <LoadingState label="Cargando el sorteo…" />;
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={raffle?.title || 'Sorteo'}
      footer={
        isOpen && !stage ? (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            <Button variant="secondary" icon={Pencil} disabled={Boolean(busy)} onClick={() => onEdit(raffle)}>
              Editar
            </Button>
            <Button icon={Shuffle} loading={busy === 'draw'} disabled={Boolean(busy) || raffle.phase === 'scheduled' || !enough} onClick={draw}>
              {raffle.phase === 'scheduled' ? 'Aún no empieza' : enough ? 'Sortear' : 'Faltan participantes'}
            </Button>
          </div>
        ) : null
      }
    >
      {raffle && !stage ? (
        <div className="mb-3">
          <Badge tone={PHASE_TONES[raffle.phase]}>{RAFFLE_PHASE_LABELS[raffle.phase]}</Badge>
        </div>
      ) : null}
      {body}
    </Modal>
  );
}
