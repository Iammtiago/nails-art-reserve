'use client';

import { Gift, HeartHandshake, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { formatDateNumeric, pluralize } from '@shared/format.js';
import { LOYALTY_LIMITS, ticketExpiry } from '@shared/loyalty.js';
import { addDays, isValidDate } from '@shared/time.js';
import { ApiError, apiPost } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';

/** First day of the ticket (the last one follows from the rules) and what it costs. */
function IssueForm({ clientId, prize, today, months, onDone, onStale, onCancel }) {
  const { handleError } = useAdmin();
  const [startsOn, setStartsOn] = useState(today);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      onDone(await apiPost(`/api/admin/loyalty/${clientId}/tickets`, { ...prize.body, startsOn }));
    } catch (err) {
      setSaving(false);
      const field = err instanceof ApiError ? err.fieldErrors().startsOn : '';
      if (field) setError(field);
      else {
        handleError(err);
        if (err instanceof ApiError && [404, 409, 422].includes(err.status)) onStale();
      }
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-3 rounded-2xl bg-primary-soft/60 p-4">
      <Field label="Válido desde" error={error || undefined} hint={isValidDate(startsOn) ? `Lo puede usar hasta el ${formatDateNumeric(ticketExpiry(startsOn, months))}.` : undefined}>
        {(p) => (
          <Input
            {...p}
            type="date"
            value={startsOn}
            min={today}
            max={addDays(today, LOYALTY_LIMITS.startAheadDays)}
            onChange={(e) => {
              setStartsOn(e.target.value);
              setError('');
            }}
          />
        )}
      </Field>
      <p className="text-xs text-ink-2">{prize.cost} Si te equivocas, puedes anularlo.</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onCancel}>
          Volver
        </Button>
        <Button type="submit" icon={Sparkles} loading={saving} disabled={!isValidDate(startsOn)}>
          Crear ticket dorado
        </Button>
      </div>
    </form>
  );
}

/** Every prize of the rules: the ones she reached become a golden ticket, the rest say what is missing. */
export function PrizeList({ data, onIssued, onStale }) {
  const { card, rules, now } = data;
  const [open, setOpen] = useState('');
  const prizes = rules.prizes.map((p) => ({
    key: `card-${p.at}`,
    icon: Gift,
    reward: p.reward,
    detail: pluralize(p.at, 'pintura', 'pinturas'),
    ready: card.balance >= p.at,
    missing: p.at - Math.max(0, card.balance),
    body: { source: 'card', at: p.at },
    cost: `Se vacían ${pluralize(p.at, 'pintura', 'pinturas')} de su tarjeta.`,
  }));
  if (rules.referralEvery) {
    prizes.push({
      key: 'referrals',
      icon: HeartHandshake,
      reward: rules.referralReward,
      detail: `Por traer ${pluralize(rules.referralEvery, 'clienta', 'clientas')}`,
      ready: card.referralGifts > 0,
      missing: rules.referralEvery - card.referralToward,
      body: { source: 'referrals' },
      cost: 'No gasta pinturas.',
    });
  }

  return (
    <section aria-labelledby="premios" className="mt-5">
      <h3 id="premios" className="font-sans text-sm font-semibold text-ink">
        Premios
      </h3>
      <ul className="mt-1 divide-y divide-line/60">
        {prizes.map((prize) => (
          <li key={prize.key} className="py-3">
            <div className="flex items-center gap-3">
              <prize.icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${prize.ready ? 'text-accent-ink' : 'text-ink-3'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug text-ink">{prize.reward}</p>
                <p className="text-xs text-ink-2">{prize.detail}</p>
              </div>
              {prize.ready ? (
                open === prize.key ? null : (
                  <Button size="sm" onClick={() => setOpen(prize.key)} aria-label={`Crear ticket: ${prize.reward}, ${prize.detail}`}>
                    Crear ticket
                  </Button>
                )
              ) : (
                <span className="shrink-0 text-xs font-semibold text-ink-3">{prize.missing === 1 ? 'Falta 1' : `Faltan ${prize.missing}`}</span>
              )}
            </div>
            {open === prize.key && prize.ready ? (
              <IssueForm
                clientId={card.id}
                prize={prize}
                today={now.date}
                months={rules.ticketMonths}
                onCancel={() => setOpen('')}
                onStale={() => {
                  setOpen('');
                  onStale();
                }}
                onDone={(next) => {
                  setOpen('');
                  onIssued(next);
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
