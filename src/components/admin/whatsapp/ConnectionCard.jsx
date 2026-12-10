'use client';

/* eslint-disable @next/next/no-img-element */
import { AlertCircle, CheckCircle2, Link2, PartyPopper, QrCode, RotateCw, Server, Smartphone, Unplug, UserRound, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPhone } from '@shared/phone.js';
import { ApiError, apiPost, errorMessage } from '@/lib/api';
import { useInterval } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { connectionBadge, formatCountdown, formatPairingCode, safeQr } from './whatsappModel';

const POLL_MS = 3000;
const QR_REFRESH_MS = 40000;
const PAIRING_LIMIT_MS = 3 * 60 * 1000;
const ENV_VARS = ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE'];

function StateBadge({ state }) {
  const badge = connectionBadge(state);
  return (
    <Badge tone={badge.tone}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${state === 'connecting' ? 'animate-pulse' : ''}`} aria-hidden="true" />
      {badge.label}
    </Badge>
  );
}

function NotConfigured() {
  return (
    <div className="space-y-3 text-sm text-ink-2">
      <p>
        Para que los mensajes salgan solos, el servidor necesita conectarse a <strong className="text-ink">Evolution API</strong>, el servicio que
        maneja WhatsApp. Esa parte todavía no está lista.
      </p>
      <div className="rounded-2xl bg-secondary-soft/70 p-4">
        <p className="flex items-center gap-2 font-semibold text-ink">
          <Server aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
          Pídele a quien administra el sistema que agregue en Vercel:
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {ENV_VARS.map((name) => (
            <li key={name}>
              <code className="rounded-lg bg-surface/90 px-2 py-1 font-mono text-xs font-semibold text-primary-ink">{name}</code>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-3">Después de guardarlas y volver a publicar, entra de nuevo a esta página para vincular el teléfono.</p>
      </div>
    </div>
  );
}

function Connected({ connection, justConnected, loggingOut, onLogout }) {
  return (
    <div className="space-y-4">
      {justConnected ? (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-success-soft px-3 py-2.5 text-sm font-semibold text-success">
          <PartyPopper aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          ¡Listo! WhatsApp quedó conectado. Ya puedes enviar una prueba.
        </p>
      ) : null}
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-secondary-soft/70 px-4 py-3">
          <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">
            <Smartphone aria-hidden="true" className="h-3.5 w-3.5" />
            Número
          </dt>
          <dd className="mt-1 font-semibold tabular-nums text-ink">{connection?.number ? formatPhone(connection.number) : 'No disponible'}</dd>
        </div>
        <div className="rounded-2xl bg-secondary-soft/70 px-4 py-3">
          <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">
            <UserRound aria-hidden="true" className="h-3.5 w-3.5" />
            Nombre del perfil
          </dt>
          <dd className="mt-1 truncate font-semibold text-ink">{connection?.profileName || 'Sin nombre'}</dd>
        </div>
      </dl>
      <p className="flex items-start gap-2 text-sm text-ink-2">
        <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
        Los mensajes automáticos salen desde este número. Mantén el teléfono con internet de vez en cuando para que la sesión no se cierre.
      </p>
      <Button variant="secondary" icon={Unplug} loading={loggingOut} onClick={onLogout}>
        Desconectar
      </Button>
    </div>
  );
}

function PairingSteps() {
  return (
    <ol className="space-y-2 text-sm text-ink-2">
      {[
        'Abre WhatsApp en el teléfono del negocio.',
        <>
          Toca <strong className="text-ink">Más opciones ⋮</strong> o <strong className="text-ink">Configuración</strong> y entra a{' '}
          <strong className="text-ink">Dispositivos vinculados</strong>.
        </>,
        <>
          Toca <strong className="text-ink">Vincular dispositivo</strong>.
        </>,
        'Apunta la cámara a este código QR.',
      ].map((step, index) => (
        <li key={index} className="flex items-start gap-2.5">
          <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-secondary-soft text-xs font-bold text-primary-ink">
            {index + 1}
          </span>
          <span className="pt-0.5">{step}</span>
        </li>
      ))}
    </ol>
  );
}

function Pairing({ session, now, refreshing, onCancel }) {
  const left = PAIRING_LIMIT_MS - (now - session.startedAt);
  const code = formatPairingCode(session.pairingCode);
  return (
    <div className="grid gap-5 md:grid-cols-[auto_1fr] md:items-start">
      <div className="flex flex-col items-center gap-2">
        {session.qr ? (
          <img
            src={session.qr}
            alt="Código QR para vincular el WhatsApp del negocio"
            width={264}
            height={264}
            className={`h-64 w-64 rounded-2xl bg-white p-2 shadow-glass transition-opacity sm:h-[264px] sm:w-[264px] ${refreshing ? 'opacity-60' : ''}`}
          />
        ) : (
          <div className="grid h-64 w-64 place-items-center rounded-2xl bg-surface/80 shadow-glass sm:h-[264px] sm:w-[264px]">
            <div className="flex flex-col items-center gap-2 text-sm text-ink-2" role="status">
              <Spinner className="h-7 w-7 text-accent-ink" />
              Preparando el código…
            </div>
          </div>
        )}
        <p className="text-center text-xs text-ink-3">
          Se renueva solo · caduca en <span className="font-semibold tabular-nums text-ink-2">{formatCountdown(left)}</span>
        </p>
      </div>
      <div className="space-y-4">
        <PairingSteps />
        {code ? (
          <div className="rounded-2xl bg-secondary-soft/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">¿Sin cámara? Usa este código</p>
            <p className="code-text mt-1 text-2xl font-bold text-ink">{code}</p>
            <p className="mt-1 text-xs text-ink-2">
              En <strong>Vincular dispositivo</strong>, toca <strong>Vincular con el número de teléfono</strong> y escríbelo.
            </p>
          </div>
        ) : null}
        <p className="flex items-start gap-2 rounded-xl bg-info-soft px-3 py-2.5 text-xs font-medium text-info">
          <Smartphone aria-hidden="true" className="mt-px h-4 w-4 shrink-0" />
          Si estás viendo esto en el mismo teléfono que vas a vincular, abre el panel en una computadora u otro teléfono para escanear.
        </p>
        <p className="flex items-center gap-2 text-sm text-ink-2" role="status">
          <Spinner className="h-4 w-4 text-accent-ink" />
          Esperando que escanees el código…
        </p>
        <Button variant="ghost" icon={X} onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

/**
 * Connection with the salon's WhatsApp (Evolution API instance).
 * Pairing: POST connect shows the QR; the status is polled every 3 s, the QR renewed every 40 s,
 * and the attempt stops after 3 minutes or as soon as the state is «open».
 */
export function ConnectionCard({ state, connection, instance, onRefresh, onConnectionChange, delay }) {
  const { handleError } = useAdmin();
  const toast = useToast();
  const confirm = useConfirm();
  // idle | starting | pairing | expired
  const [phase, setPhase] = useState('idle');
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [justConnected, setJustConnected] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const requesting = useRef(false);
  // Bumped on every new attempt, cancel, expiry or success: late answers of an old attempt are ignored.
  const attempt = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const connected = state === 'open';
  const pairing = phase === 'pairing';

  const requestQr = useCallback(
    async ({ initial }) => {
      // Renewals never overlap; a new attempt (button) always goes through.
      if (requesting.current && !initial) return;
      requesting.current = true;
      if (initial) attempt.current += 1;
      const mine = attempt.current;
      if (initial) {
        setError('');
        setPhase('starting');
      } else {
        setRefreshing(true);
      }
      try {
        const result = await apiPost('/api/admin/whatsapp/connect');
        if (!alive.current || mine !== attempt.current) return;
        if (result?.state === 'open') {
          setSession(null);
          setPhase('idle');
          setJustConnected(true);
          onConnectionChange({ state: 'open' });
          onRefresh();
          return;
        }
        const startedAt = Date.now();
        setSession((current) => ({
          startedAt: initial || !current ? startedAt : current.startedAt,
          qr: safeQr(result?.qr) || (initial ? null : current?.qr || null),
          pairingCode: result?.pairingCode || (initial ? null : current?.pairingCode || null),
        }));
        if (initial) setNow(startedAt);
        setPhase('pairing');
        if (result?.state) onConnectionChange({ state: result.state });
      } catch (err) {
        if (!alive.current || mine !== attempt.current) return;
        if (err instanceof ApiError && err.status === 401) {
          handleError(err);
          return;
        }
        if (err instanceof ApiError && err.code === 'WHATSAPP_NOT_CONFIGURED') {
          setSession(null);
          setPhase('idle');
          toast.error(err.message);
          onRefresh();
          return;
        }
        // A failed renewal keeps the current QR on screen; only the first attempt shows the error.
        if (initial) {
          setPhase('idle');
          setError(errorMessage(err));
        }
      } finally {
        requesting.current = false;
        if (alive.current) setRefreshing(false);
      }
    },
    [handleError, onConnectionChange, onRefresh, toast],
  );

  // Status every 3 s while the QR is on screen (and ask for the QR again if it has not arrived yet).
  useInterval(
    () => {
      onRefresh();
      if (!session?.qr && !session?.pairingCode) requestQr({ initial: false });
    },
    POLL_MS,
    pairing,
  );
  // WhatsApp QR codes expire: a fresh one every 40 s.
  useInterval(() => requestQr({ initial: false }), QR_REFRESH_MS, pairing);

  // Countdown and the 3-minute limit.
  useEffect(() => {
    if (!pairing || !session) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const stop = setTimeout(() => {
      attempt.current += 1;
      setPhase('expired');
      setSession(null);
    }, Math.max(0, PAIRING_LIMIT_MS - (Date.now() - session.startedAt)));
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
    };
  }, [pairing, session?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scanned: the status turns «open».
  useEffect(() => {
    if (!connected || phase === 'idle') return;
    attempt.current += 1;
    setPhase('idle');
    setSession(null);
    setJustConnected(true);
    toast.success('¡WhatsApp conectado!');
  }, [connected, phase, toast]);

  async function logout() {
    const ok = await confirm({
      title: '¿Desconectar WhatsApp?',
      message: 'Tus clientas dejarán de recibir los mensajes automáticos hasta que vuelvas a vincular un teléfono.',
      confirmLabel: 'Sí, desconectar',
      cancelLabel: 'Volver',
      tone: 'danger',
    });
    if (!ok) return;
    setLoggingOut(true);
    try {
      const result = await apiPost('/api/admin/whatsapp/logout');
      if (!alive.current) return;
      setJustConnected(false);
      onConnectionChange({ state: result?.state || 'close', number: null, profileName: null });
      toast.success('WhatsApp desconectado.');
      onRefresh();
    } catch (err) {
      handleError(err);
    } finally {
      if (alive.current) setLoggingOut(false);
    }
  }

  const cancelPairing = () => {
    attempt.current += 1;
    setPhase('idle');
    setSession(null);
  };

  let body;
  if (state === 'not_configured') {
    body = <NotConfigured />;
  } else if (connected) {
    body = <Connected connection={connection} justConnected={justConnected} loggingOut={loggingOut} onLogout={logout} />;
  } else if (pairing && session) {
    body = <Pairing session={session} now={now} refreshing={refreshing} onCancel={cancelPairing} />;
  } else {
    const expired = phase === 'expired';
    body = (
      <div className="space-y-4">
        {expired ? (
          <p role="status" className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2.5 text-sm font-medium text-warning">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            El código venció sin que se escaneara. Genera otro cuando tengas el teléfono a mano.
          </p>
        ) : (
          <p className="text-sm text-ink-2">
            Vincula el WhatsApp del negocio (como en WhatsApp Web) y tus clientas recibirán solas la confirmación, el recordatorio y los avisos de cambios.
          </p>
        )}
        {connection?.error && !expired ? (
          <p className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            {connection.error}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2.5 text-sm font-medium text-danger">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        ) : null}
        <Button
          icon={expired || error ? RotateCw : QrCode}
          loading={phase === 'starting'}
          onClick={() => requestQr({ initial: true })}
          className="w-full sm:w-auto"
        >
          {expired ? 'Generar otro código' : error ? 'Intentar de nuevo' : 'Conectar WhatsApp'}
        </Button>
      </div>
    );
  }

  return (
    <ConfigCard
      id="conexion"
      icon={Link2}
      title="Conexión"
      description="El número desde el que salen los mensajes automáticos."
      aside={<StateBadge state={pairing && !connected ? 'connecting' : state} />}
      delay={delay}
    >
      {body}
      {instance && state !== 'not_configured' ? <p className="mt-4 text-xs text-ink-3">Instancia: {instance}</p> : null}
    </ConfigCard>
  );
}
