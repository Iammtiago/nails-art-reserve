'use client';

import { Plus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { pluralize } from '@shared/format.js';
import { LOYALTY_LIMITS } from '@shared/loyalty.js';
import { fieldErrorsFor, loyaltyRulesSchema } from '@shared/schemas.js';
import { ApiError, apiPut } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Stepper } from './Stepper';

const L = LOYALTY_LIMITS;
const orNo = (n) => (n ? String(n) : 'No');
const bottles = (n) => (n ? `+${n}` : 'No');

function Section({ title, children }) {
  return (
    <fieldset className="space-y-4 rounded-2xl bg-primary-soft/50 p-4">
      <legend className="float-left mb-4 w-full font-sans text-sm font-bold text-ink">{title}</legend>
      {children}
    </fieldset>
  );
}

/** One prize: how many bottles it asks for and what she gets. */
function PrizeRow({ prize, index, errors, removable, onChange, onRemove }) {
  return (
    <li className="space-y-3 border-t border-line/60 pt-4 first:border-0 first:pt-0">
      <div className="flex items-end justify-between gap-2">
        <Field label="Con estas pinturas" error={errors[`prizes.${index}.at`]}>
          {(p) => <Stepper {...p} label={`pinturas del premio ${index + 1}`} value={prize.at} min={1} max={L.bottlesMax} onChange={(at) => onChange({ ...prize, at })} />}
        </Field>
        {removable ? <IconButton icon={Trash2} label={`Quitar el premio ${index + 1}`} onClick={onRemove} /> : null}
      </div>
      <Field label="Gana" error={errors[`prizes.${index}.reward`]}>
        {(p) => <Input {...p} value={prize.reward} onChange={(e) => onChange({ ...prize, reward: e.target.value })} maxLength={L.rewardMax} autoComplete="off" />}
      </Field>
    </li>
  );
}

function DateField({ label, hint, value, error, onChange }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(p) => (
        <div className="flex gap-2">
          <Input {...p} type="date" value={value} onChange={(e) => onChange(e.target.value)} />
          {value ? (
            <Button variant="ghost" onClick={() => onChange('')} aria-label={`Borrar la fecha de «${label}»`}>
              Borrar
            </Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

function RulesForm({ rules, onSaved, onClose }) {
  const { handleError } = useAdmin();
  const toast = useToast();
  // `key` keeps each row's inputs in place while prizes are added or removed.
  const [form, setForm] = useState(() => ({ ...rules, prizes: rules.prizes.map((p, key) => ({ ...p, key })) }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors({});
  };
  const setPrize = (index, prize) => set('prizes', form.prizes.map((p, i) => (i === index ? prize : p)));
  function addPrize() {
    const used = new Set(form.prizes.map((p) => p.at));
    let at = Math.max(...used) + 5;
    if (at > L.bottlesMax) at = Array.from({ length: L.bottlesMax }, (_, i) => i + 1).find((n) => !used.has(n));
    set('prizes', [...form.prizes, { at, reward: '', key: Math.max(...form.prizes.map((p) => p.key)) + 1 }]);
  }
  const stepper = (key, label, min, max, format) => (p) => <Stepper {...p} label={label} value={form[key]} min={min} max={max} format={format} onChange={(v) => set(key, v)} />;

  async function submit(event) {
    event.preventDefault();
    const body = { ...form, prizes: form.prizes.map(({ at, reward }) => ({ at, reward })) };
    const local = fieldErrorsFor(loyaltyRulesSchema, body);
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setSaving(true);
    try {
      await apiPut('/api/admin/loyalty/rules', body);
      toast.success('Reglas guardadas.');
      onSaved();
      onClose();
    } catch (error) {
      const fields = error instanceof ApiError ? error.fieldErrors() : {};
      if (Object.keys(fields).length) setErrors(fields);
      else handleError(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Section title="Premios por pinturas">
        <ul className="clear-both space-y-4">
          {form.prizes.map((prize, i) => (
            <PrizeRow
              key={prize.key}
              prize={prize}
              index={i}
              errors={errors}
              removable={form.prizes.length > 1}
              onChange={(next) => setPrize(i, next)}
              onRemove={() => set('prizes', form.prizes.filter((_, at) => at !== i))}
            />
          ))}
        </ul>
        {errors.prizes ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {errors.prizes}
          </p>
        ) : null}
        {form.prizes.length < L.prizesMax ? (
          <Button variant="secondary" size="sm" icon={Plus} onClick={addPrize}>
            Agregar premio
          </Button>
        ) : null}
        <p className="text-xs text-ink-2">El premio que pide más pinturas marca el tamaño de la tarjeta. Cada premio gasta sus pinturas.</p>
      </Section>

      <Section title="Pinturas extra">
        <Field label="Por volver pronto" hint="Se suma a la pintura normal de la visita." error={errors.returnBottles} className="clear-both">
          {stepper('returnBottles', 'pinturas por volver pronto', 0, L.bonusMax, bottles)}
        </Field>
        {form.returnBottles ? (
          <Field label="Si vuelve en estos días o menos" error={errors.returnDays}>
            {stepper('returnDays', 'días', L.returnDaysMin, L.returnDaysMax)}
          </Field>
        ) : null}
        <Field label="Por cada clienta que recomiende" hint="Cuenta cuando la recomendada viene a su primera cita." error={errors.referralBottles}>
          {stepper('referralBottles', 'pinturas por recomendar', 0, L.bonusMax, bottles)}
        </Field>
      </Section>

      <Section title="Regalo por recomendar">
        <Field label="Clientas que debe traer" hint={form.referralEvery ? `Un regalo cada ${pluralize(form.referralEvery, 'clienta', 'clientas')}. No gasta pinturas.` : 'Apagado.'} error={errors.referralEvery} className="clear-both">
          {stepper('referralEvery', 'clientas', 0, L.referralEveryMax, orNo)}
        </Field>
        {form.referralEvery ? (
          <Field label="Gana" error={errors.referralReward}>
            {(p) => <Input {...p} value={form.referralReward} onChange={(e) => set('referralReward', e.target.value)} maxLength={L.rewardMax} autoComplete="off" />}
          </Field>
        ) : null}
      </Section>

      <Section title="Ticket dorado y fechas">
        <Field label="Meses para usarlo" error={errors.ticketMonths} className="clear-both">
          {stepper('ticketMonths', 'meses', 1, L.ticketMonthsMax)}
        </Field>
        <DateField label="Contar visitas desde" hint="Vacío: cuentan todas las de su historial." value={form.since} error={errors.since} onChange={(v) => set('since', v)} />
        {form.returnBottles ? (
          <DateField label="Contar «volver pronto» desde" hint="Vacío: también cuenta en las visitas viejas." value={form.bonusSince} error={errors.bonusSince} onChange={(v) => set('bonusSince', v)} />
        ) : null}
      </Section>

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" icon={Save} loading={saving}>
          Guardar
        </Button>
      </div>
    </form>
  );
}

export function RulesModal({ open, rules, onClose, onSaved }) {
  return (
    <Modal open={open && Boolean(rules)} onClose={onClose} title="Reglas de fidelidad" description="Valen para todas las tarjetas. Los tickets ya creados no cambian." size="md">
      {rules ? <RulesForm rules={rules} onClose={onClose} onSaved={onSaved} /> : null}
    </Modal>
  );
}
