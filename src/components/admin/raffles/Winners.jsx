'use client';

import { Check, MessageCircle, RefreshCw, Trophy, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { RAFFLE_LIMITS } from '@shared/raffle.js';
import { fieldErrorsFor, raffleReplaceSchema } from '@shared/schemas.js';
import { instantLabel } from '@/components/admin/loyalty/loyaltyUtils';
import { PhoneText } from '@/components/admin/clients/ClientBits';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { activeWinners, winnerHref } from './raffleUtils';

function ReplaceForm({ winner, busy, onReplace, onCancel }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const submit = (event) => {
    event.preventDefault();
    const local = fieldErrorsFor(raffleReplaceSchema, { reason });
    if (local.reason) setError(local.reason);
    else onReplace(winner, reason);
  };
  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-3 rounded-xl bg-primary-soft/60 p-3">
      <Field label="¿Por qué se cambia?" hint="Se elige otra al azar de la misma lista." error={error || undefined} required>
        {(p) => (
          <Input
            {...p}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError('');
            }}
            maxLength={RAFFLE_LIMITS.reasonMax}
            autoComplete="off"
          />
        )}
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Volver
        </Button>
        <Button type="submit" size="sm" icon={RefreshCw} loading={busy}>
          Elegir otra
        </Button>
      </div>
    </form>
  );
}

/** Winners of a drawn raffle: write to her, mark the prize as delivered or draw another one. */
export function Winners({ raffle, businessName, timezone, busy, onDelivered, onReplace }) {
  const [replacing, setReplacing] = useState('');
  const current = activeWinners(raffle).sort((a, b) => a.position - b.position);
  const replaced = raffle.winners.filter((w) => w.replacedAt);
  return (
    <section aria-labelledby="ganadoras">
      <h3 id="ganadoras" className="flex items-center gap-2 font-sans text-sm font-semibold text-ink">
        <Trophy aria-hidden="true" className="h-4 w-4 text-accent-ink" />
        {current.length === 1 ? 'Ganadora' : 'Ganadoras'}
      </h3>
      <ul className="mt-2 space-y-2">
        {current.map((w) => (
          <li key={w.clientId} className="rounded-2xl bg-secondary-soft/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-display text-xl font-semibold leading-tight text-ink">{w.name}</p>
                <PhoneText phone={w.phone} className="text-sm text-ink-2" />
              </div>
              {w.deliveredAt ? (
                <Badge tone="success">
                  <Check aria-hidden="true" className="h-3.5 w-3.5" />
                  Premio entregado
                </Badge>
              ) : (
                <Badge tone="warning">Por entregar</Badge>
              )}
            </div>
            {replacing === w.clientId ? (
              <ReplaceForm
                winner={w}
                busy={busy === `replace:${w.clientId}`}
                onCancel={() => setReplacing('')}
                onReplace={async (winner, reason) => {
                  await onReplace(winner, reason);
                  setReplacing('');
                }}
              />
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="whatsapp" icon={MessageCircle} href={winnerHref(w, raffle, businessName)} target="_blank" rel="noopener noreferrer">
                  Avisarle
                </Button>
                <Button size="sm" variant="secondary" icon={w.deliveredAt ? Undo2 : Check} loading={busy === `delivered:${w.clientId}`} disabled={Boolean(busy)} onClick={() => onDelivered(w, !w.deliveredAt)}>
                  {w.deliveredAt ? 'Aún no entregado' : 'Marcar entregado'}
                </Button>
                {w.deliveredAt ? null : (
                  <Button size="sm" variant="ghost" icon={RefreshCw} disabled={Boolean(busy)} onClick={() => setReplacing(w.clientId)}>
                    Elegir otra
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {replaced.length ? (
        <ul className="mt-3 space-y-1 text-xs text-ink-3">
          {replaced.map((w) => (
            <li key={w.clientId}>
              Se cambió a {w.name}: {w.replacedReason}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-ink-3">
        Sorteado el {instantLabel(raffle.drawnAt, timezone)} por {raffle.drawnBy}. La lista quedó guardada y ya no cambia.
      </p>
    </section>
  );
}
