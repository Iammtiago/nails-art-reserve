'use client';

import { Info, Zap } from 'lucide-react';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Toggle } from '@/components/ui/Controls';
import { ReminderTiming, SaveStatus } from './ReminderTiming';

/** Which automatic messages go out. Every switch saves on its own. */
export function AutoMessagesCard({ prefs, onChange, saveStatus, connected, delay, className = '' }) {
  const master = prefs.whatsappEnabled;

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
            <ReminderTiming prefs={prefs} onChange={onChange} disabled={!master || !prefs.reminders} />
          </div>
          <Toggle
            checked={prefs.ticketImage}
            onChange={(value) => onChange('ticketImage', value)}
            disabled={!master}
            label="Enviar el ticket QR como imagen"
            description="La confirmación y el aviso de cambio llevan la imagen del QR, para que lo muestre al llegar."
          />
          <Toggle
            checked={prefs.changes}
            onChange={(value) => onChange('changes', value)}
            disabled={!master}
            label="Avisos de cambios"
            description="Si la cita se reagenda o se cancela, le avisamos."
          />
          <Toggle
            checked={prefs.dailyAgenda}
            onChange={(value) => onChange('dailyAgenda', value)}
            disabled={!master}
            label="Agenda de hoy a las 6:00 a. m."
            description="Te llega a tu propio chat de WhatsApp: quién reconfirmó y a quién te toca escribirle."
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
