'use client';

import { Hourglass, Send } from 'lucide-react';
import Link from 'next/link';
import { formatWeekdayDayMonth, pluralize } from '@shared/format.js';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useSendPending } from './useSendPending';

/** «Sáb 21 nov, Mié 25 nov y 2 días más». */
function datesLabel(dates) {
  const shown = dates.slice(0, 4).map(formatWeekdayDayMonth);
  const more = dates.length - shown.length;
  if (more > 0) return `${shown.join(', ')} y ${pluralize(more, 'día más', 'días más')}`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} y ${shown.at(-1)}` : shown[0] || '';
}

/**
 * «N mensajes por enviar · Enviar los de mañana · Enviar todos». Used in WhatsApp (above the list)
 * and in Citas. The main button only touches tomorrow's appointments (their reminders included);
 * «Enviar todos» asks first and says which days it reaches (Tiago, 2026-12-11: one tap sent a month
 * of confirmations). `tomorrow`: { date, count, otherDates } from the server.
 * `linkToWhatsApp`: adds «Ver cuáles» (in Citas, where the list is not on the page).
 */
export function SendPendingBar({ count, tomorrow, connected = true, onDone, linkToWhatsApp = false, className = '' }) {
  const { send, running, progress } = useSendPending({ onDone });
  const confirm = useConfirm();
  const forTomorrow = Number(tomorrow?.count) || 0;
  const otherDates = Array.isArray(tomorrow?.otherDates) ? tomorrow.otherDates : [];
  if (!count && !forTomorrow && !running) return null;
  const done = progress.sent + progress.failed + progress.skipped;
  const total = forTomorrow + Math.max(0, count - forTomorrow);

  const sendAll = async () => {
    const ok = await confirm({
      title: `¿Enviar los ${count} mensajes pendientes?`,
      message: otherDates.length
        ? `También salen los de citas de otros días: ${datesLabel(otherDates)}. Si solo quieres los de mañana, usa «Enviar los de mañana».`
        : 'Salen todos los mensajes que esperan.',
      confirmLabel: 'Sí, enviar todos',
    });
    if (ok) send('all');
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col gap-3 rounded-2xl border border-accent/20 bg-accent-soft/70 px-4 py-3 sm:flex-row sm:items-center ${className}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="tile h-10 w-10 shrink-0">
          <Hourglass aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">
            {running
              ? `Enviando… ${pluralize(done, 'listo', 'listos')}`
              : forTomorrow
                ? `${pluralize(forTomorrow, 'mensaje', 'mensajes')} para las citas de mañana${count > forTomorrow ? ` · ${count} por enviar en total` : ''}`
                : `${pluralize(total, 'mensaje de WhatsApp', 'mensajes de WhatsApp')} por enviar`}
          </p>
          <p className="mt-0.5 text-xs text-ink-2">
            {connected
              ? 'Salen uno a uno, con unos segundos entre cada uno. Los «Sin confirmar» no se incluyen: revisa el chat y usa «Reintentar».'
              : 'WhatsApp no está conectado: conéctalo para poder enviarlos.'}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {linkToWhatsApp ? (
          <Link
            href="/admin/whatsapp#por-enviar"
            className="inline-flex min-h-[44px] items-center rounded-xl px-3 text-sm font-semibold text-primary-ink transition hover:bg-primary-soft"
          >
            Ver cuáles
          </Link>
        ) : null}
        {forTomorrow ? (
          <Button icon={Send} loading={running} disabled={!connected || running} onClick={() => send('tomorrow', tomorrow?.date || null)}>
            {running ? 'Enviando…' : `Enviar los de mañana (${forTomorrow})`}
          </Button>
        ) : null}
        {count ? (
          <Button variant={forTomorrow ? 'secondary' : 'primary'} icon={forTomorrow ? undefined : Send} disabled={!connected || running} onClick={sendAll}>
            {`Enviar todos (${count})`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
