'use client';

import { AlertCircle, CheckCircle2, FlaskConical, Send } from 'lucide-react';
import { useState } from 'react';
import { PHONE_HINT, formatPhone, normalizePhone } from '@shared/phone.js';
import { testMessage } from '@shared/whatsapp-messages.js';
import { ApiError, apiPost, errorMessage } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { ChatBubble } from './WhatsAppText';

const INVALID_PHONE = 'Revisa el número: por ejemplo 0414 123 4567 o +57 300 123 4567.';

/** Sends the test message to any number to check that the connection works. */
export function TestCard({ businessName, connected, configured, onSent, delay, className = '' }) {
  const { handleError } = useAdmin();
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [result, setResult] = useState(null); // { tone: 'success' | 'danger', text }
  const [sending, setSending] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (sending) return;
    const normalized = normalizePhone(phone);
    if (!normalized) {
      setPhoneError(phone.trim() ? INVALID_PHONE : 'Escribe el número que recibirá la prueba.');
      setResult(null);
      return;
    }
    setPhoneError('');
    setResult(null);
    setSending(true);
    try {
      // A leading + keeps numbers from other countries valid when the server normalizes again.
      const { message } = await apiPost('/api/admin/whatsapp/test', { phone: `+${normalized}` });
      if (message?.status === 'failed') {
        setResult({ tone: 'danger', text: message.lastError || 'No se pudo enviar la prueba.' });
      } else if (message?.status === 'sent') {
        setResult({ tone: 'success', text: `Prueba enviada a ${formatPhone(normalized)}. Revisa ese WhatsApp.` });
      } else {
        setResult({ tone: 'success', text: `La prueba para ${formatPhone(normalized)} está en camino: llega en unos segundos.` });
      }
      if (message) onSent(message);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        handleError(error);
      } else if (error instanceof ApiError && error.fieldErrors().phone) {
        setPhoneError(error.fieldErrors().phone);
      } else {
        setResult({ tone: 'danger', text: errorMessage(error) });
      }
    } finally {
      setSending(false);
    }
  }

  const ready = configured && connected;

  return (
    <ConfigCard
      id="prueba"
      icon={FlaskConical}
      title="Enviar una prueba"
      description="Comprueba que todo funciona antes de que les llegue a tus clientas."
      delay={delay}
      className={className}
    >
      <form onSubmit={submit} noValidate className="space-y-3">
        <Field label="Número de WhatsApp" hint={PHONE_HINT} error={phoneError} required>
          {(p) => (
            <Input
              {...p}
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              enterKeyHint="send"
              maxLength={25}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                setPhoneError('');
              }}
              placeholder="0414 123 4567"
            />
          )}
        </Field>
        <Button type="submit" icon={Send} loading={sending} disabled={!ready} className="w-full sm:w-auto">
          Enviar prueba
        </Button>
        {!ready ? <p className="text-xs text-ink-3">Conecta WhatsApp primero para poder enviar la prueba.</p> : null}
      </form>

      <div aria-live="polite">
        {result ? (
          <p
            className={`mt-3 flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-medium ${
              result.tone === 'success' ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'
            }`}
          >
            {result.tone === 'success' ? (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            {result.text}
          </p>
        ) : null}
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Mensaje de prueba</p>
        <ChatBubble text={testMessage({ businessName })} side="in" />
      </div>
    </ConfigCard>
  );
}
