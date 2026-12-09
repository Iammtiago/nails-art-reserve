'use client';

import { CheckCircle2, Info, Zap } from 'lucide-react';
import { REMINDER_MINUTES_OPTIONS, humanizeMinutes } from '@shared/whatsapp-messages.js';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Toggle } from '@/components/ui/Controls';
import { Field, Select } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';

function SaveStatus({ status }) {
  return (
    <p aria-live="polite" className="flex min-h-[20px] items-center gap-1.5 text-xs font-medium text-ink-3">
      {status === 'saving' ? (
        <>
          <Spinner className="h-3.5 w-3.5" />
          Guardando…
        </>
      ) : status === 'saved' ? (
        <>
          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-success" />
          Cambios guardados
        </>
      ) : null}
    </p>
  );
}

/** Which automatic messages go out. Every switch saves on its own. */
export function AutoMessagesCard({ prefs, onChange, saveStatus, connected, delay, className = '' }) {
  const master = prefs.whatsappEnabled;
  const minutes = Number(prefs.reminderMinutes);
  const known = REMINDER_MINUTES_OPTIONS.includes(minutes);

  return (
    <ConfigCard
      id="automaticos"
      icon={Zap}
      title="Mensajes automáticos"
      description="Elige qué le llega a tus clientas. Los cambios se guardan solos."
      delay={delay}
      className={className}
    >
      <div className="space-y-4">
        <div className="rounded-2xl bg-secondary-soft/70 px-4 py-2">
          <Toggle
            checked={master}
            onChange={(value) => onChange('whatsappEnabled', value)}
            label="Enviar mensajes por WhatsApp"
            description={master ? 'Encendido: los mensajes salen solos.' : 'Apagado: no sale ningún mensaje automático.'}
          />
        </div>

        <fieldset className={`space-y-4 transition-opacity ${master ? '' : 'opacity-60'}`} aria-describedby={master ? undefined : 'automaticos-pausa'}>
          <legend className="sr-only">Tipos de mensaje</legend>
          <Toggle
            checked={prefs.confirmations}
            onChange={(value) => onChange('confirmations', value)}
            disabled={!master}
            label="Confirmación al reservar"
            description="Apenas reserva, le llega su cita con el código."
          />
          <div className="space-y-3">
            <Toggle
              checked={prefs.reminders}
              onChange={(value) => onChange('reminders', value)}
              disabled={!master}
              label="Recordatorio antes de la cita"
              description="Un aviso para que no se le olvide."
            />
            <Field label="¿Cuánto antes?" className="sm:max-w-xs">
              {(p) => (
                <Select
                  {...p}
                  value={minutes}
                  disabled={!master || !prefs.reminders}
                  onChange={(event) => onChange('reminderMinutes', Number(event.target.value))}
                >
                  {known || !Number.isFinite(minutes) ? null : <option value={minutes}>{humanizeMinutes(minutes)} antes</option>}
                  {REMINDER_MINUTES_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {humanizeMinutes(value)} antes
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Toggle
            checked={prefs.changes}
            onChange={(value) => onChange('changes', value)}
            disabled={!master}
            label="Avisos de cambios"
            description="Si la cita se reagenda o se cancela, le avisamos."
          />
        </fieldset>

        {!master ? (
          <p id="automaticos-pausa" className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2.5 text-sm font-medium text-warning">
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            Los mensajes están en pausa. Enciende el interruptor de arriba para volver a enviarlos.
          </p>
        ) : !connected ? (
          <p className="flex items-start gap-2 rounded-xl bg-info-soft px-3 py-2.5 text-sm font-medium text-info">
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            Los mensajes solo salen cuando WhatsApp está conectado.
          </p>
        ) : null}

        <SaveStatus status={saveStatus} />
      </div>
    </ConfigCard>
  );
}
