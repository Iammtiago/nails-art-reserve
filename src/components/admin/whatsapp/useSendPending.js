'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { pluralize } from '@shared/format.js';
import { apiPost } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { useToast } from '@/components/ui/Toast';

// Each call sends what fits in a few seconds (a pause between sends protects the business number);
// the panel calls again while messages remain and the last round moved something.
const MAX_ROUNDS = 12;

/**
 * «Enviar todos los pendientes»: POST /api/admin/whatsapp/send-pending until nothing remains.
 * progress: { sent, failed, skipped } of the whole run while it lasts.
 */
export function useSendPending({ onDone } = {}) {
  const { handleError } = useAdmin();
  const toast = useToast();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ sent: 0, failed: 0, skipped: 0 });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const sendAll = useCallback(async () => {
    if (running) return;
    setRunning(true);
    const total = { sent: 0, failed: 0, skipped: 0 };
    setProgress(total);
    let remaining = 0;
    try {
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const result = await apiPost('/api/admin/whatsapp/send-pending');
        total.sent += Number(result?.sent) || 0;
        total.failed += Number(result?.failed) || 0;
        total.skipped += Number(result?.skipped) || 0;
        remaining = Number(result?.remaining) || 0;
        if (alive.current) setProgress({ ...total });
        // Done, a round that sent nothing new, or one with failures (the next round would only retry
        // them, burning their attempts and counting them twice): stop instead of hammering it.
        if (!remaining || Number(result?.failed) || !(Number(result?.sent) || Number(result?.skipped))) break;
      }
      if (total.sent) toast.success(`${pluralize(total.sent, 'mensaje enviado', 'mensajes enviados')}.`);
      if (total.failed) toast.error(`${pluralize(total.failed, 'mensaje falló', 'mensajes fallaron')}. Revisa el motivo en cada uno.`);
      if (!total.sent && !total.failed) toast.info(total.skipped ? 'Ya no hacía falta enviarlos: sus citas cambiaron.' : 'No había mensajes por enviar.');
      else if (remaining && !total.failed) toast.info(`Quedan ${remaining} por enviar. Vuelve a tocar «Enviar todos».`);
    } catch (error) {
      handleError(error);
    } finally {
      if (alive.current) setRunning(false);
      onDone?.();
    }
  }, [running, toast, handleError, onDone]);

  return { sendAll, running, progress };
}
