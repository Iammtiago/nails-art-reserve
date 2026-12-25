'use client';

/* eslint-disable @next/next/no-img-element */
import { Ban, Check, MessageCircle, RotateCw, Share2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDateNumeric } from '@shared/format.js';
import { formatGoldCode, goldTicketMessage } from '@shared/loyalty.js';
import { formatPhone } from '@shared/phone.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { ApiError, apiGet, apiPatch, apiPost } from '@/lib/api';
import { createGoldTicketBlob, saveTicketImage } from '@/lib/ticket-image';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { TICKET_PHASES, instantLabel } from './loyaltyUtils';

/** The ticket PNG, ready before the tap: iOS only opens the share sheet inside the gesture. */
function useGoldImage(ticket) {
  const { settings } = useAdmin();
  const [image, setImage] = useState({ status: 'preparing', blob: null, url: '' });
  const [attempt, setAttempt] = useState(0);
  const businessName = settings?.businessName || 'Nails Art';
  const logoUrl = settings?.logoUrl;
  const { code, name, reward, startsOn, expiresOn, demo } = ticket;

  useEffect(() => {
    let url = '';
    let alive = true;
    setImage({ status: 'preparing', blob: null, url: '' });
    createGoldTicketBlob({ ticket: { code, name, reward, startsOn, expiresOn, demo }, businessName, logoUrl })
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setImage({ status: 'ready', blob, url });
      })
      .catch(() => alive && setImage({ status: 'error', blob: null, url: '' }));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [code, name, reward, startsOn, expiresOn, demo, businessName, logoUrl, attempt]);

  return { ...image, businessName, retry: () => setAttempt((n) => n + 1) };
}

/** A golden ticket as the client gets it, to send it, mark it as used or cancel it. */
export function GoldTicketModal({ ticket: initial, onClose, onChanged }) {
  const { settings, handleError } = useAdmin();
  const toast = useToast();
  const confirm = useConfirm();
  const [ticket, setTicket] = useState(initial);
  const [busy, setBusy] = useState('');
  const image = useGoldImage(ticket);
  const phase = TICKET_PHASES[ticket.phase];
  const open = ticket.phase === 'active' || ticket.phase === 'scheduled';
  const text = ticket.demo ? 'Ticket de prueba, sin validez.' : goldTicketMessage(ticket, image.businessName);

  async function run(key, call, message) {
    setBusy(key);
    try {
      setTicket((await call()).ticket);
      toast.success(message);
      onChanged?.();
    } catch (error) {
      handleError(error);
      // Someone else changed it: show it as it is now.
      if (error instanceof ApiError && [409, 422].includes(error.status)) {
        apiGet(`/api/admin/loyalty/tickets/${ticket.code}`)
          .then((fresh) => setTicket(fresh.ticket))
          .catch(() => {});
        onChanged?.();
      }
    } finally {
      setBusy('');
    }
  }

  const setUsed = (used) => run('used', () => apiPatch(`/api/admin/loyalty/tickets/${ticket.code}`, { used }), used ? 'Ticket usado. ¡Que lo disfrute!' : 'El ticket vuelve a estar activo.');

  async function cancel() {
    const back = ticket.source === 'card' ? `Vuelven a su tarjeta las ${ticket.bottles} pinturas.` : `Vuelven a contar sus ${ticket.referrals} recomendadas.`;
    const ok = await confirm({ title: '¿Anular este ticket?', message: `${back} El ticket dejará de servir aunque ya se lo hayas enviado.`, confirmLabel: 'Anular ticket', tone: 'danger' });
    if (ok) await run('cancel', () => apiPost(`/api/admin/loyalty/tickets/${ticket.code}/cancel`), 'Ticket anulado.');
  }

  function share() {
    setBusy('share');
    saveTicketImage(image.blob, ticket.code, { prefix: 'ticket-dorado', title: 'Ticket dorado', text })
      .then((result) => {
        if (result === 'downloaded') toast.success('Imagen descargada. Adjúntala en su chat.');
      })
      .catch(() => toast.error('No se pudo guardar la imagen. Intenta de nuevo.'))
      .finally(() => setBusy(''));
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Ticket dorado"
      description={`${ticket.name}${ticket.phone ? ` · ${formatPhone(ticket.phone)}` : ''}`}
      footer={
        open ? (
          <div className={`grid gap-2 ${ticket.demo ? '' : 'sm:grid-cols-2'}`}>
            <Button icon={image.status === 'error' ? RotateCw : Share2} onClick={image.status === 'error' ? image.retry : share} loading={busy === 'share'} disabled={image.status === 'preparing' || Boolean(busy)}>
              {image.status === 'error' ? 'Reintentar imagen' : 'Compartir imagen'}
            </Button>
            {ticket.demo ? null : (
              <Button variant="whatsapp" icon={MessageCircle} href={whatsappLink(ticket.phone, text)} target="_blank" rel="noopener noreferrer">
                Abrir su chat
              </Button>
            )}
          </div>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={phase.tone}>{phase.label}</Badge>
        <p className="font-mono text-sm font-bold tracking-wider text-ink">{formatGoldCode(ticket.code)}</p>
      </div>
      {ticket.demo ? <p className="mt-3 rounded-xl bg-warning-soft px-3 py-2 text-sm font-medium text-warning">Es de prueba: no se lo envíes a la clienta.</p> : null}
      <div className="mx-auto mt-3 grid aspect-[2/3] w-full max-w-[19rem] place-items-center overflow-hidden rounded-2xl bg-primary-soft/60" aria-live="polite">
        {image.status === 'ready' ? (
          <img
            src={image.url}
            alt={`Ticket dorado de ${ticket.name}: ${ticket.reward}. Válido del ${formatDateNumeric(ticket.startsOn)} al ${formatDateNumeric(ticket.expiresOn)}.`}
            className={`enter h-full w-full object-contain ${open ? '' : 'opacity-60 grayscale'}`}
          />
        ) : image.status === 'error' ? (
          <p className="px-6 text-center text-sm text-ink-2">No pudimos crear la imagen. El ticket sí quedó guardado.</p>
        ) : (
          <>
            <Spinner />
            <span className="sr-only">Preparando la imagen…</span>
          </>
        )}
      </div>

      {ticket.closedAt ? (
        <p className="mt-3 text-center text-sm text-ink-2">
          {phase.label} el {instantLabel(ticket.closedAt, settings?.timezone)} por {ticket.closedBy}.
        </p>
      ) : null}
      {ticket.phase === 'expired' ? <p className="mt-3 text-center text-sm text-ink-2">Ya venció. Si quieres darle otra oportunidad, anúlalo y crea uno nuevo.</p> : null}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {ticket.phase === 'active' ? (
          <Button variant="secondary" icon={Check} onClick={() => setUsed(true)} loading={busy === 'used'} disabled={Boolean(busy)}>
            Marcar usado
          </Button>
        ) : null}
        {ticket.phase === 'used' ? (
          <Button variant="secondary" icon={Undo2} onClick={() => setUsed(false)} loading={busy === 'used'} disabled={Boolean(busy)}>
            No lo usó
          </Button>
        ) : null}
        {open || ticket.phase === 'expired' ? (
          <Button variant="ghost" icon={Ban} onClick={cancel} loading={busy === 'cancel'} disabled={Boolean(busy)}>
            Anular
          </Button>
        ) : null}
      </div>
    </Modal>
  );
}
