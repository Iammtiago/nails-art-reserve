'use client';

import { Save, Ticket } from 'lucide-react';
import { useState } from 'react';
import { RAFFLE_ENTRY_MODES, RAFFLE_LIMITS } from '@shared/raffle.js';
import { fieldErrorsFor, raffleSchema } from '@shared/schemas.js';
import { addDays } from '@shared/time.js';
import { ApiError, apiPost, apiPut } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { Stepper } from '@/components/admin/loyalty/Stepper';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';

const MODES = {
  visits: { title: 'Por visita', text: 'Quien más viene, más oportunidades tiene.' },
  client: { title: 'Por clienta', text: 'Todas con la misma oportunidad.' },
};

function RaffleForm({ raffle, today, onClose, onSaved }) {
  const { handleError } = useAdmin();
  const toast = useToast();
  const [form, setForm] = useState(() => ({
    title: raffle?.title || '',
    prize: raffle?.prize || '',
    startDate: raffle?.startDate || today,
    endDate: raffle?.endDate || (today ? addDays(today, 30) : ''),
    entryMode: raffle?.entryMode || 'visits',
    winnersCount: raffle?.winnersCount || 1,
  }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function submit(event) {
    event.preventDefault();
    const local = fieldErrorsFor(raffleSchema, form);
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setSaving(true);
    try {
      const saved = raffle ? await apiPut(`/api/admin/raffles/${raffle.id}`, form) : await apiPost('/api/admin/raffles', form);
      toast.success(raffle ? 'Sorteo actualizado.' : 'Sorteo creado.');
      onSaved(saved);
    } catch (error) {
      const fields = error instanceof ApiError ? error.fieldErrors() : {};
      if (Object.keys(fields).length) setErrors(fields);
      else handleError(error);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field label="Nombre del sorteo" error={errors.title} required>
        {(p) => <Input {...p} value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={RAFFLE_LIMITS.titleMax} autoComplete="off" />}
      </Field>
      <Field label="Premio" error={errors.prize} required>
        {(p) => <Input {...p} value={form.prize} onChange={(e) => set('prize', e.target.value)} maxLength={RAFFLE_LIMITS.prizeMax} autoComplete="off" />}
      </Field>
      <div className="grid gap-4 min-[420px]:grid-cols-2">
        <Field label="Desde" error={errors.startDate} required>
          {(p) => <Input {...p} type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />}
        </Field>
        <Field label="Hasta" error={errors.endDate} required>
          {(p) => <Input {...p} type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set('endDate', e.target.value)} />}
        </Field>
      </div>
      <fieldset>
        <legend className="field-label">Oportunidades</legend>
        <div className="grid gap-2 min-[420px]:grid-cols-2">
          {RAFFLE_ENTRY_MODES.map((mode) => (
            <label
              key={mode}
              className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface/80 p-3 transition has-[:checked]:border-accent has-[:checked]:bg-accent-soft/70 has-[:focus-visible]:shadow-focus"
            >
              <input type="radio" name="entryMode" value={mode} checked={form.entryMode === mode} onChange={() => set('entryMode', mode)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-accent)]" />
              <span>
                <span className="block text-sm font-semibold text-ink">{MODES[mode].title}</span>
                <span className="block text-xs text-ink-2">{MODES[mode].text}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Ganadoras" error={errors.winnersCount}>
        {(p) => <Stepper {...p} label="ganadoras" value={form.winnersCount} min={1} max={RAFFLE_LIMITS.winnersMax} onChange={(v) => set('winnersCount', v)} />}
      </Field>
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" icon={raffle ? Save : Ticket} loading={saving}>
          {raffle ? 'Guardar cambios' : 'Crear sorteo'}
        </Button>
      </div>
    </form>
  );
}

/** raffle: null to create one. */
export function RaffleFormModal({ open, raffle = null, today, onClose, onSaved }) {
  return (
    <Modal open={open} onClose={onClose} title={raffle ? 'Editar sorteo' : 'Nuevo sorteo'} description="Participan solas las clientas atendidas entre esas fechas. También puedes agregar a mano.">
      {open ? <RaffleForm key={raffle?.id || 'new'} raffle={raffle} today={today} onClose={onClose} onSaved={onSaved} /> : null}
    </Modal>
  );
}
