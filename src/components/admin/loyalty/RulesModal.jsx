'use client';

import { Save } from 'lucide-react';
import { useState } from 'react';
import { LOYALTY_LIMITS } from '@shared/loyalty.js';
import { fieldErrorsFor, loyaltyRulesSchema } from '@shared/schemas.js';
import { ApiError, apiPut } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Stepper } from './Stepper';

function RulesForm({ rules, onSaved, onClose }) {
  const { handleError } = useAdmin();
  const toast = useToast();
  const [form, setForm] = useState({ visitsRequired: rules.visitsRequired, reward: rules.reward, since: rules.since });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function submit(event) {
    event.preventDefault();
    const local = fieldErrorsFor(loyaltyRulesSchema, form);
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setSaving(true);
    try {
      await apiPut('/api/admin/loyalty/rules', form);
      toast.success('Tarjeta actualizada.');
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
    <form onSubmit={submit} noValidate className="space-y-5">
      <Field label="Pinturas por tarjeta" hint="Cada visita atendida llena una." error={errors.visitsRequired}>
        {(p) => (
          <Stepper {...p} label="pinturas" value={form.visitsRequired} min={LOYALTY_LIMITS.visitsMin} max={LOYALTY_LIMITS.visitsMax} onChange={(v) => set('visitsRequired', v)} />
        )}
      </Field>
      <Field label="Regalo al llenarla" hint="Lo que recibe la clienta. Puedes dejarlo vacío por ahora." error={errors.reward}>
        {(p) => <Input {...p} value={form.reward} onChange={(e) => set('reward', e.target.value)} maxLength={LOYALTY_LIMITS.rewardMax} autoComplete="off" />}
      </Field>
      <Field label="Contar visitas desde" hint="Vacío: cuentan todas las visitas de su historial." error={errors.since}>
        {(p) => (
          <div className="flex gap-2">
            <Input {...p} type="date" value={form.since} onChange={(e) => set('since', e.target.value)} />
            {form.since ? (
              <Button variant="ghost" onClick={() => set('since', '')}>
                Borrar
              </Button>
            ) : null}
          </div>
        )}
      </Field>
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
    <Modal open={open && Boolean(rules)} onClose={onClose} title="Reglas de la tarjeta" description="El cambio vale para todas las tarjetas. Los regalos ya entregados no cambian." size="sm" placement="top">
      {rules ? <RulesForm rules={rules} onClose={onClose} onSaved={onSaved} /> : null}
    </Modal>
  );
}
