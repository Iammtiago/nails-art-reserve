'use client';

import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { WhatsAppPanel } from '@/components/admin/whatsapp/WhatsAppPanel';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/Controls';
import { ErrorState, LoadingState } from '@/components/ui/States';

export default function WhatsAppPage() {
  const { handleError } = useAdmin();
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;
  const [refreshing, setRefreshing] = useState(false);

  const state = useAsync((signal) => apiGet('/api/admin/whatsapp', null, { signal }), []);
  const { reload, setData } = state;

  // An expired session (also during the quiet refreshes) goes back to the login.
  useEffect(() => {
    if (state.error instanceof ApiError && state.error.status === 401) handleErrorRef.current(state.error);
  }, [state.error]);

  const refresh = useCallback(() => reload({ silent: true }), [reload]);

  const refreshNow = async () => {
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow="Mensajes automáticos"
        title="WhatsApp"
        description="Conecta el WhatsApp del negocio y tus clientas recibirán solas la confirmación, el recordatorio y los avisos de cambios."
        actions={
          state.data ? (
            <Button variant="secondary" icon={RotateCw} loading={refreshing} onClick={refreshNow}>
              Actualizar
            </Button>
          ) : null
        }
      />
      {state.data ? (
        <WhatsAppPanel data={state.data} setData={setData} refresh={refresh} />
      ) : state.error ? (
        <div className="glass enter">
          <ErrorState error={state.error} onRetry={() => state.reload()} />
        </div>
      ) : (
        <div className="glass enter">
          <LoadingState label="Cargando WhatsApp…" />
        </div>
      )}
    </div>
  );
}
