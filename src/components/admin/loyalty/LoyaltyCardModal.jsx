'use client';

import { Gift, PencilLine, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { pluralize } from '@shared/format.js';
import { LOYALTY_LIMITS } from '@shared/loyalty.js';
import { formatPhone } from '@shared/phone.js';
import { fieldErrorsFor, loyaltyAdjustSchema } from '@shared/schemas.js';
import { ApiError, apiGet, apiPost } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { cardStatus, instantLabel, moveTitle, signed } from './loyaltyUtils';
import { PolishCard } from './PolishCard';
import { Stepper } from './Stepper';

function AdjustForm({ clientId, onDone, onCancel }) {
  const { handleError } = useAdmin();
  const [delta, setDelta] = useState(1);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const local = fieldErrorsFor(loyaltyAdjustSchema, { delta, reason });
    if (local.reason || local.delta) {
      setError(local.reason || local.delta);
      return;
    }
    setSaving(true);
    try {
      onDone(await apiPost(`/api/admin/loyalty/${clientId}/adjust`, { delta, reason }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) setError(err.fieldErrors().reason || err.message);
      else handleError(err);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-4 space-y-4 rounded-2xl bg-primary-soft/60 p-4">
      <Field label="Pinturas para agregar o quitar">
        {(p) => <Stepper {...p} label="pinturas" value={delta} min={-LOYALTY_LIMITS.adjustMax} max={LOYALTY_LIMITS.adjustMax} onChange={setDelta} format={signed} />}
      </Field>
      <Field label="Motivo" error={error || undefined} required>
        {(p) => (
          <Input
            {...p}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError('');
            }}
            maxLength={LOYALTY_LIMITS.reasonMax}
            autoComplete="off"
          />
        )}
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" loading={saving}>
          {delta > 0 ? `Agregar ${pluralize(delta, 'pintura', 'pinturas')}` : `Quitar ${pluralize(-delta, 'pintura', 'pinturas')}`}
        </Button>
      </div>
    </form>
  );
}

/** Her card in large, the gift, the hand adjustment and everything that moved it. */
export function LoyaltyCardModal({ client, onClose, onChanged }) {
  const { settings, handleError } = useAdmin();
  const toast = useToast();
  const confirm = useConfirm();
  const [adjusting, setAdjusting] = useState(false);
  const [busy, setBusy] = useState('');
  const state = useAsync((signal) => (client ? apiGet(`/api/admin/loyalty/${client.id}`, null, { signal }) : Promise.resolve(null)), [client?.id]);
  if (!client) return null;
  const data = state.data?.card?.id === client.id ? state.data : null;

  const apply = (next, message) => {
    state.setData(next);
    onChanged?.();
    toast.success(message);
  };

  async function run(key, path, message) {
    setBusy(key);
    try {
      apply(await apiPost(`/api/admin/loyalty/${client.id}${path}`), message);
    } catch (error) {
      handleError(error);
      // Someone else moved this card: show it as it is now.
      if (error instanceof ApiError && [404, 409, 422].includes(error.status)) {
        state.reload({ silent: true });
        onChanged?.();
      }
    } finally {
      setBusy('');
    }
  }

  async function redeem() {
    const { card, rules } = data;
    const ok = await confirm({
      title: `¿Entregar el regalo a ${card.name}?`,
      message: `${rules.reward ? `${rules.reward}. ` : ''}Se vacían ${rules.visitsRequired} pinturas y empieza una tarjeta nueva${card.extra ? ` con ${pluralize(card.extra, 'pintura', 'pinturas')}` : ''}. Puedes deshacerlo después.`,
      confirmLabel: 'Entregar regalo',
    });
    if (ok) await run('redeem', '/redeem', 'Regalo entregado. ¡Tarjeta nueva!');
  }

  async function undo(move) {
    const ok = await confirm({
      title: '¿Deshacer esta entrega?',
      message: `Vuelven a su tarjeta las ${-move.delta} pinturas que se vaciaron.`,
      confirmLabel: 'Deshacer entrega',
    });
    if (ok) await run(move.id, `/moves/${move.id}/undo`, 'Entrega deshecha.');
  }

  let body;
  if (data) {
    const { card, moves, rules } = data;
    body = (
      <>
        <section aria-label="Tarjeta" className="rounded-2xl bg-secondary-soft/60 p-4 sm:p-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-display text-3xl font-semibold leading-none text-ink">
              {card.filled}
              <span className="text-lg text-ink-3"> / {card.required}</span>
            </p>
            <p className="text-right text-sm font-semibold text-accent-ink">{cardStatus(card)}</p>
          </div>
          <PolishCard filled={card.filled} required={card.required} className="mx-auto mt-3 max-w-sm" />
          <p className="mt-3 text-sm text-ink-2">
            <Gift aria-hidden="true" className="-mt-0.5 mr-1.5 inline h-4 w-4 text-accent-ink" />
            {rules.reward ? (
              <>
                Regalo: <span className="font-semibold text-ink">{rules.reward}</span>
              </>
            ) : (
              'Aún no has escrito el regalo. Hazlo en «Reglas».'
            )}
          </p>
          {card.balance < 0 ? (
            <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
              Debe {pluralize(-card.balance, 'pintura', 'pinturas')}: se quitó una asistencia después de entregarle el regalo.
            </p>
          ) : null}
          {card.extra ? <p className="mt-2 text-xs text-ink-2">Ya tiene {pluralize(card.extra, 'pintura', 'pinturas')} para la siguiente tarjeta.</p> : null}
        </section>

        {adjusting ? (
          <AdjustForm
            clientId={client.id}
            onCancel={() => setAdjusting(false)}
            onDone={(next) => {
              setAdjusting(false);
              apply(next, 'Tarjeta ajustada.');
            }}
          />
        ) : null}

        <section aria-labelledby="movimientos" className="mt-5">
          <h3 id="movimientos" className="font-sans text-sm font-semibold text-ink">
            Movimientos
          </h3>
          <ul className="mt-1 divide-y divide-line/60">
            <li className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="text-ink-2">Visitas atendidas{rules.since ? ' que cuentan' : ''}</span>
              <span className="font-semibold tabular-nums text-ink">{signed(card.visits)}</span>
            </li>
            {moves.map((move) => (
              <li key={move.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-semibold ${move.undone ? 'text-ink-3 line-through' : 'text-ink'}`}>{moveTitle(move)}</p>
                  <p className="text-xs text-ink-3">
                    {instantLabel(move.createdAt, settings?.timezone)} · {move.by}
                  </p>
                </div>
                {move.kind === 'redeem' && !move.undone ? (
                  <Button size="sm" variant="ghost" icon={Undo2} loading={busy === move.id} disabled={Boolean(busy)} onClick={() => undo(move)}>
                    Deshacer
                  </Button>
                ) : null}
                <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{signed(move.delta)}</span>
              </li>
            ))}
          </ul>
        </section>
      </>
    );
  } else if (state.error) {
    body = <ErrorState error={state.error} onRetry={() => state.reload()} />;
  } else {
    body = <LoadingState label="Cargando su tarjeta…" />;
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={data?.card.name || client.name}
      description={formatPhone(data?.card.phone || client.phone)}
      footer={
        data ? (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" icon={PencilLine} onClick={() => setAdjusting(true)} disabled={adjusting || Boolean(busy)}>
              Ajustar a mano
            </Button>
            <Button icon={Gift} onClick={redeem} loading={busy === 'redeem'} disabled={!data.card.canRedeem || Boolean(busy)}>
              {data.card.canRedeem ? 'Entregar regalo' : `${data.card.missing === 1 ? 'Le falta' : 'Le faltan'} ${data.card.missing}`}
            </Button>
          </div>
        ) : null
      }
    >
      {body}
    </Modal>
  );
}
