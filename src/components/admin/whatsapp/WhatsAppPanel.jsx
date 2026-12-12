'use client';

import { AlertTriangle, CheckCheck, Hourglass, MessageCircle, Send } from 'lucide-react';
import { useCallback, useState } from 'react';
import { formatPhone } from '@shared/phone.js';
import { apiPost } from '@/lib/api';
import { useInterval } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { Stat } from '@/components/ui/Controls';
import { useToast } from '@/components/ui/Toast';
import { AutoMessagesCard } from './AutoMessagesCard';
import { ConnectionCard } from './ConnectionCard';
import { MessageList, RecentMessages } from './RecentMessages';
import { SendPendingBar } from './SendPendingBar';
import { TemplatesCard } from './TemplatesCard';
import { TestCard } from './TestCard';
import { useNotificationPrefs } from './useNotificationPrefs';
import { connectionState } from './whatsappModel';

const BACKGROUND_REFRESH_MS = 30000;

function WhatsAppStats({ state, connection, stats }) {
  const sent = Number(stats?.sent24h) || 0;
  const failed = Number(stats?.failed24h) || 0;
  const pending = Number(stats?.pending) || 0;
  const connectedHint =
    state === 'open'
      ? connection?.number
        ? formatPhone(connection.number)
        : 'WhatsApp en línea'
      : state === 'connecting'
        ? 'Vinculando…'
        : state === 'not_configured'
          ? 'Falta el servidor'
          : 'Sin vincular';
  // Short values: the tiles are narrow on phones.
  const items = [
    { label: 'Conectado', value: state === 'open' ? 'Sí' : 'No', hint: connectedHint, icon: MessageCircle },
    { label: 'Enviados', value: sent, hint: 'últimas 24 h', icon: CheckCheck, tone: 'success' },
    { label: 'Fallidos', value: failed, hint: failed ? 'Revisa el historial' : 'últimas 24 h', icon: AlertTriangle, tone: failed ? 'danger' : 'brand' },
    { label: 'Pendientes', value: pending, hint: 'por salir', icon: Hourglass, tone: 'accent' },
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((stat, index) => (
        <div key={stat.label} className="enter" style={{ animationDelay: `${index * 50}ms` }}>
          <Stat label={stat.label} value={stat.value} hint={stat.hint} icon={stat.icon} tone={stat.tone} featured={index === 0} />
        </div>
      ))}
    </div>
  );
}

/** Everything «Enviar todos» would send, with each appointment in view, and the button itself. */
function PendingCard({ items, count, tomorrow, connected, timezone, today, retryingId, onRetry, onSent }) {
  if (!count && !tomorrow?.count) return null;
  return (
    <section id="por-enviar" aria-labelledby="por-enviar-titulo" className="glass enter scroll-mt-24 mb-4 p-4 sm:mb-5 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink">
          <Send aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id="por-enviar-titulo" className="font-display text-lg font-semibold leading-tight sm:text-xl">
            Por enviar
          </h2>
          <p className="mt-1 text-sm text-ink-2">Mensajes que todavía no le llegan a la clienta, con su cita.</p>
        </div>
      </div>
      <SendPendingBar count={count} tomorrow={tomorrow} connected={connected} onDone={onSent} className="mb-4" />
      <MessageList items={items} timezone={timezone} today={today} retryingId={retryingId} onRetry={onRetry} />
    </section>
  );
}

/**
 * Whole WhatsApp section. `data` is GET /api/admin/whatsapp; `refresh()` reloads it quietly and
 * `setData(updater)` patches it locally (after connect, logout, test or retry).
 */
export function WhatsAppPanel({ data, setData, refresh }) {
  const { settings, handleError } = useAdmin();
  const toast = useToast();
  const { prefs, change, status } = useNotificationPrefs(data.prefs);
  const [retryingId, setRetryingId] = useState(null);

  const businessName = settings?.businessName || 'Nails Art';
  const state = connectionState(data.configured, data.connection);
  const connected = state === 'open';
  const recent = Array.isArray(data.recent) ? data.recent : [];
  const pending = Array.isArray(data.pending) ? data.pending : [];
  const today = settings?.now?.date || '';

  // Keeps the history and the counters fresh while the page is open.
  useInterval(refresh, BACKGROUND_REFRESH_MS);

  const patchConnection = useCallback(
    (patch) => setData((d) => (d ? { ...d, connection: { ...(d.connection || {}), ...patch } } : d)),
    [setData],
  );

  const upsertMessage = useCallback(
    (message) =>
      setData((d) => {
        if (!d) return d;
        const list = Array.isArray(d.recent) ? d.recent : [];
        const exists = list.some((m) => m.id === message.id);
        return { ...d, recent: exists ? list.map((m) => (m.id === message.id ? { ...m, ...message } : m)) : [message, ...list] };
      }),
    [setData],
  );

  const onTestSent = useCallback(
    (message) => {
      upsertMessage(message);
      refresh();
    },
    [upsertMessage, refresh],
  );

  async function retry(item) {
    if (retryingId) return;
    setRetryingId(item.id);
    try {
      const { message } = await apiPost(`/api/admin/whatsapp/messages/${encodeURIComponent(item.id)}/retry`);
      if (message) upsertMessage(message);
      if (message?.status === 'sent') toast.success('Mensaje enviado.');
      else if (message?.status === 'failed') toast.error(message.lastError || 'Volvió a fallar. Revisa la conexión e intenta más tarde.');
      else if (message?.status === 'skipped') toast.info(message.lastError || 'Ya no hacía falta enviarlo.');
      else toast.info('Mensaje en cola: sale en unos segundos.');
      refresh();
    } catch (error) {
      handleError(error);
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <>
      <WhatsAppStats state={state} connection={data.connection} stats={data.stats} />
      <PendingCard
        items={pending}
        count={Number(data.stats?.pending) || pending.length}
        tomorrow={data.tomorrow}
        connected={connected}
        timezone={settings?.timezone}
        today={today}
        retryingId={retryingId}
        onRetry={retry}
        onSent={refresh}
      />

      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2 lg:items-start">
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5">
          <ConnectionCard
            state={state}
            connection={data.connection}
            instance={data.instance}
            onRefresh={refresh}
            onConnectionChange={patchConnection}
            delay={100}
          />
          <TestCard businessName={businessName} configured={data.configured} connected={connected} onSent={onTestSent} delay={200} />
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5">
          <AutoMessagesCard prefs={prefs} onChange={change} saveStatus={status} connected={connected} delay={150} />
          <TemplatesCard businessName={businessName} logoUrl={settings?.logoUrl} prefs={prefs} onChange={change} delay={250} />
        </div>
        <div className="lg:col-span-2">
          <RecentMessages items={recent} timezone={settings?.timezone} today={today} retryingId={retryingId} onRetry={retry} delay={300} />
        </div>
      </div>
    </>
  );
}
