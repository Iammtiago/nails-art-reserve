'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { useInterval } from '@/lib/hooks';
import { SendPendingBar } from './SendPendingBar';

const REFRESH_MS = 60_000;

/**
 * In Citas: shows the «Enviar los de mañana / Enviar todos» bar only when some wait.
 * Quiet on errors: the WhatsApp section is where problems are explained.
 */
export function PendingWhatsAppBanner({ onSent, className = '' }) {
  const [summary, setSummary] = useState(null);

  const load = useCallback(async () => {
    try {
      setSummary(await apiGet('/api/admin/whatsapp/pending'));
    } catch {
      setSummary(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useInterval(load, REFRESH_MS);

  const onDone = useCallback(() => {
    load();
    onSent?.();
  }, [load, onSent]);

  if (!summary?.enabled || !(summary.count || summary.tomorrow?.count)) return null;
  return <SendPendingBar count={summary.count} tomorrow={summary.tomorrow} onDone={onDone} linkToWhatsApp className={`enter mb-4 ${className}`} />;
}
