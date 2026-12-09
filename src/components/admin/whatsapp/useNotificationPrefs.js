'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_NOTIFICATIONS } from '@shared/whatsapp-messages.js';
import { ApiError, apiPut } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { useToast } from '@/components/ui/Toast';

/**
 * WhatsApp preferences, saved one field at a time (PUT /api/settings { notifications: { key } }).
 * Optimistic: the switch moves at once and goes back if the server says no.
 * status: 'idle' | 'saving' | 'saved'
 */
export function useNotificationPrefs(initial) {
  const { handleError } = useAdmin();
  const toast = useToast();
  const [prefs, setPrefs] = useState(() => ({ ...DEFAULT_NOTIFICATIONS, ...(initial || {}) }));
  const [pending, setPending] = useState(0);
  const [savedOnce, setSavedOnce] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  // Latest request per field: an older answer never overwrites a newer choice.
  const seq = useRef({});
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const change = useCallback(
    async (key, value) => {
      const previous = prefsRef.current[key];
      if (previous === value) return;
      const id = (seq.current[key] || 0) + 1;
      seq.current[key] = id;
      setPrefs((p) => ({ ...p, [key]: value }));
      setPending((n) => n + 1);
      try {
        const response = await apiPut('/api/settings', { notifications: { [key]: value } });
        const saved = response?.settings?.notifications;
        if (alive.current && seq.current[key] === id && saved && key in saved) setPrefs((p) => ({ ...p, [key]: saved[key] }));
        if (alive.current) setSavedOnce(true);
      } catch (error) {
        if (!alive.current) return;
        if (seq.current[key] === id) setPrefs((p) => ({ ...p, [key]: previous }));
        if (error instanceof ApiError && error.status === 401) handleError(error);
        else if (error instanceof ApiError && error.details.length) toast.error(`No se guardó el cambio: ${error.details[0].message}`);
        else toast.error(`No se guardó el cambio. ${error instanceof ApiError ? error.message : 'Intenta de nuevo.'}`);
      } finally {
        if (alive.current) setPending((n) => n - 1);
      }
    },
    [handleError, toast],
  );

  const status = pending > 0 ? 'saving' : savedOnce ? 'saved' : 'idle';
  return { prefs, change, status };
}
