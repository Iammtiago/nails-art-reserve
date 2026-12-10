'use client';

import { Hourglass, Send } from 'lucide-react';
import Link from 'next/link';
import { pluralize } from '@shared/format.js';
import { Button } from '@/components/ui/Button';
import { useSendPending } from './useSendPending';

/**
 * «N mensajes por enviar · Enviar todos». Used in WhatsApp (above the list) and in Citas.
 * `linkToWhatsApp`: adds «Ver cuáles» (in Citas, where the list is not on the page).
 */
export function SendPendingBar({ count, connected = true, onDone, linkToWhatsApp = false, className = '' }) {
  const { sendAll, running, progress } = useSendPending({ onDone });
  if (!count && !running) return null;
  const done = progress.sent + progress.failed + progress.skipped;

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
              ? `Enviando… ${pluralize(done, 'listo', 'listos')} de ${Math.max(count, done)}`
              : `${pluralize(count, 'mensaje de WhatsApp', 'mensajes de WhatsApp')} por enviar`}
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
        <Button icon={Send} loading={running} disabled={!connected || running} onClick={sendAll}>
          {running ? 'Enviando…' : `Enviar todos (${count})`}
        </Button>
      </div>
    </div>
  );
}
