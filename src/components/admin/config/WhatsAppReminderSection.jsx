'use client';

import { MessageCircle, MessageSquareText } from 'lucide-react';
import Link from 'next/link';
import { ReminderTiming, SaveStatus } from '@/components/admin/whatsapp/ReminderTiming';
import { useNotificationPrefs } from '@/components/admin/whatsapp/useNotificationPrefs';
import { Toggle } from '@/components/ui/Controls';
import { ConfigCard } from './ConfigCard';

/**
 * WhatsApp reminder in Configuración (Tiago, 2026-12-10: «que se configure en configuración»).
 * Saves on its own, like the WhatsApp section: it never waits for the bar at the bottom.
 */
export function WhatsAppReminderSection({ initial, delay, className = '' }) {
  const { prefs, change, status } = useNotificationPrefs(initial);
  const off = !prefs.whatsappEnabled;

  return (
    <ConfigCard
      id="recordatorio-whatsapp"
      icon={MessageCircle}
      title="Recordatorio por WhatsApp"
      description="Cuándo le llega a la clienta el recordatorio de su cita. Se guarda solo."
      delay={delay}
      className={className}
    >
      <div className="space-y-4">
        <Toggle
          checked={prefs.reminders}
          onChange={(value) => change('reminders', value)}
          disabled={off}
          label="Enviar recordatorio"
          description={off ? 'Los mensajes de WhatsApp están apagados en la sección WhatsApp.' : 'Un aviso para que no se le olvide.'}
        />
        <ReminderTiming prefs={prefs} onChange={change} disabled={off || !prefs.reminders} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SaveStatus status={status} />
          <Link
            href="/admin/whatsapp#plantillas"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-primary-ink transition hover:bg-primary-soft"
          >
            <MessageSquareText aria-hidden="true" className="h-4 w-4" />
            Editar los textos
          </Link>
        </div>
      </div>
    </ConfigCard>
  );
}
