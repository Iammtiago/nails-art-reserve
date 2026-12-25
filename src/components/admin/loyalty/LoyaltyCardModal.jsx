'use client';

import { PencilLine, Ticket } from 'lucide-react';
import { useState } from 'react';
import { pluralize } from '@shared/format.js';
import { LOYALTY_LIMITS } from '@shared/loyalty.js';
import { formatPhone } from '@shared/phone.js';
import { fieldErrorsFor, loyaltyAdjustSchema } from '@shared/schemas.js';
import { ApiError, apiGet, apiPost } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { GoldTicketModal } from './GoldTicketModal';
import { TICKET_PHASES, cardStatus, instantLabel, moveTitle, signed } from './loyaltyUtils';
import { PolishCard } from './PolishCard';
import { PrizeList } from './PrizeList';
import { Referrals } from './Referrals';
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

/** What her activity filled, one line per rule. */
function Earned({ card, rules }) {
  const { visits, returns, referrals } = card.earned;
  const lines = [['Visitas atendidas', visits]];
  if (returns && rules.returnBottles) lines.push([`Volvió en ${rules.returnDays} días o menos (${returns})`, returns * rules.returnBottles]);
  if (referrals && rules.referralBottles) lines.push([`Recomendadas que vinieron (${referrals})`, referrals * rules.referralBottles]);
  return lines.map(([label, value]) => (
    <li key={label} className="flex items-center justify-between gap-3 py-3 text-sm">
      <span className="text-ink-2">{label}</span>
      <span className="font-semibold tabular-nums text-ink">{signed(value)}</span>
    </li>
  ));
}

function MoveItem({ move, timezone, onOpen }) {
  const cancelled = move.ticket?.phase === 'cancelled';
  return (
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-semibold ${cancelled ? 'text-ink-3 line-through' : 'text-ink'}`}>{moveTitle(move)}</p>
        <p className="text-xs text-ink-3">
          {instantLabel(move.createdAt, timezone)} · {move.by}
          {move.ticket ? ` · ${TICKET_PHASES[move.ticket.phase].label}` : ''}
        </p>
      </div>
      {move.ticket ? (
        <Button size="sm" variant="ghost" icon={Ticket} onClick={() => onOpen(move.ticket)} aria-label={`Ver ticket: ${move.ticket.reward}`}>
          Ver
        </Button>
      ) : null}
      <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{signed(cancelled ? 0 : move.delta)}</span>
    </li>
  );
}

/** Her card in large, the prizes, who she recommended, the hand adjustment and everything that moved it. */
export function LoyaltyCardModal({ client, onClose, onChanged }) {
  const { settings } = useAdmin();
  const toast = useToast();
  const [adjusting, setAdjusting] = useState(false);
  const [ticket, setTicket] = useState(null);
  const state = useAsync((signal) => (client ? apiGet(`/api/admin/loyalty/${client.id}`, null, { signal }) : Promise.resolve(null)), [client?.id]);
  if (!client) return null;
  const data = state.data?.card?.id === client.id ? state.data : null;

  const apply = (next, message) => {
    state.setData(next);
    onChanged?.();
    if (message) toast.success(message);
  };
  const refresh = () => {
    state.reload({ silent: true });
    onChanged?.();
  };

  let body;
  if (data) {
    const { card, moves, referrals, rules } = data;
    body = (
      <>
        {data.demo ? <p className="mb-3 rounded-xl bg-warning-soft px-3 py-2 text-sm font-medium text-warning">Demo: lo que hagas aquí no contará cuando empiece el programa.</p> : null}
        <section aria-label="Tarjeta" className="rounded-2xl bg-secondary-soft/60 p-4 sm:p-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-display text-3xl font-semibold leading-none text-ink">
              {card.filled}
              <span className="text-lg text-ink-3"> / {card.required}</span>
            </p>
            <p className="text-right text-sm font-semibold text-accent-ink">{cardStatus(card)}</p>
          </div>
          <PolishCard filled={card.filled} required={card.required} className="mx-auto mt-3 max-w-sm" />
          {card.balance < 0 ? (
            <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
              Debe {pluralize(-card.balance, 'pintura', 'pinturas')}: después de darle un premio se quitó algo que las llenaba.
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

        <PrizeList
          data={data}
          onStale={refresh}
          onIssued={({ ticket: created, ...next }) => {
            apply(next);
            setTicket(created);
          }}
        />
        <Referrals clientId={client.id} referrals={referrals} onChanged={apply} />

        <section aria-labelledby="movimientos" className="mt-5">
          <h3 id="movimientos" className="font-sans text-sm font-semibold text-ink">
            Movimientos
          </h3>
          <ul className="mt-1 divide-y divide-line/60">
            <Earned card={card} rules={rules} />
            {moves.map((move) => (
              <MoveItem key={move.id} move={move} timezone={settings?.timezone} onOpen={setTicket} />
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
    <>
      <Modal
        open
        onClose={onClose}
        title={data?.card.name || client.name}
        description={formatPhone(data?.card.phone || client.phone)}
        footer={
          data ? (
            <Button variant="secondary" icon={PencilLine} onClick={() => setAdjusting(true)} disabled={adjusting} className="w-full sm:w-auto">
              Ajustar a mano
            </Button>
          ) : null
        }
      >
        {body}
      </Modal>
      {ticket ? <GoldTicketModal key={ticket.code} ticket={ticket} onClose={() => setTicket(null)} onChanged={refresh} /> : null}
    </>
  );
}
