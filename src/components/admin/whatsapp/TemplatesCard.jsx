'use client';

import { MessageSquareText, RotateCcw, Save } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '@shared/format.js';
import { addDays, toMinutes } from '@shared/time.js';
import {
  DEFAULT_TEMPLATES,
  EVENING_FALLBACK_MINUTES,
  SAMPLE_APPOINTMENT,
  TEMPLATE_FIELDS,
  TEMPLATE_MAX_CHARS,
  reminderWhen,
  renderMessage,
} from '@shared/whatsapp-messages.js';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Badge } from '@/components/ui/Badge';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { Button } from '@/components/ui/Button';
import { Segmented } from '@/components/ui/Controls';
import { Textarea } from '@/components/ui/Field';
import { ChatBubble } from './WhatsAppText';

const TABS = [
  { value: 'confirmation', label: 'Confirmación' },
  { value: 'reminder', label: 'Recordatorio' },
  { value: 'rescheduled', label: 'Reagendada' },
  { value: 'cancelled', label: 'Cancelada' },
];

const ACTORS = [
  { value: 'client', label: 'La clienta' },
  { value: 'admin', label: 'Tú, desde el panel' },
];

const fromMinutes = (total) => {
  const m = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Minutes before the sample appointment when its reminder would go out with these settings. */
function sampleLead(prefs) {
  if (prefs.reminderMode !== 'eveningBefore') return prefs.reminderMinutes;
  return 1440 - toMinutes(prefs.reminderTime) + toMinutes(SAMPLE_APPOINTMENT.timeSlot);
}

/** The original text unless she changed it: saving the untouched starting text keeps the original. */
function storedValue(kind, draft) {
  const clean = draft.replace(/\r\n?/g, '\n').trim();
  return clean === DEFAULT_TEMPLATES[kind] ? '' : clean;
}

/**
 * Edit the four automatic messages and see them as the client gets them. A template uses fields
 * such as {nombre}; an empty template is the original text (which adapts to who made the change).
 */
export function TemplatesCard({ businessName, logoUrl, prefs, onChange, delay, className = '' }) {
  const [kind, setKind] = useState('confirmation');
  const [actor, setActor] = useState('client');
  const stored = prefs.templates || {};
  const [drafts, setDrafts] = useState(() => Object.fromEntries(TABS.map(({ value }) => [value, stored[value] || DEFAULT_TEMPLATES[value]])));
  const textareaRef = useRef(null);
  // The real link of this site (the server uses its own APP_URL; same page).
  const [appUrl, setAppUrl] = useState('');
  useEffect(() => setAppUrl(window.location.origin), []);

  const draft = drafts[kind];
  const custom = Boolean(stored[kind]);
  const dirty = storedValue(kind, draft) !== (stored[kind] || '');
  const tooLong = draft.trim().length > TEMPLATE_MAX_CHARS;

  const lead = sampleLead(prefs);
  const text = useMemo(() => {
    const appointment = { ...SAMPLE_APPOINTMENT, rescheduledBy: actor, cancelledBy: actor };
    const template = custom || dirty ? storedValue(kind, draft) || DEFAULT_TEMPLATES[kind] : '';
    const previewPrefs = { ...prefs, templates: { ...stored, [kind]: template } };
    const reminder = kind === 'reminder';
    const today = reminder && lead > toMinutes(SAMPLE_APPOINTMENT.timeSlot) ? addDays(SAMPLE_APPOINTMENT.date, -1) : SAMPLE_APPOINTMENT.date;
    return renderMessage(kind, { businessName, appointment, appUrl, prefs: previewPrefs, today, minutesLeft: reminder ? lead : undefined });
  }, [kind, actor, businessName, appUrl, prefs, stored, draft, custom, dirty, lead]);

  const enabled = prefs.whatsappEnabled && (kind === 'confirmation' ? prefs.confirmations : kind === 'reminder' ? prefs.reminders : prefs.changes);
  const when = {
    confirmation: `Sale apenas se agenda la cita, en la página o desde el panel${prefs.ticketImage ? ', con la imagen del ticket QR' : ''}.`,
    reminder:
      prefs.reminderMode === 'eveningBefore'
        ? `Sale la noche anterior a las ${formatTime(prefs.reminderTime)}. Si reservó después de esa hora, sale ${reminderWhen(prefs, EVENING_FALLBACK_MINUTES)}.`
        : `Sale ${reminderWhen(prefs, prefs.reminderMinutes)} de la cita.`,
    rescheduled: `Sale cuando la cita cambia de día u hora${prefs.ticketImage ? ', con la imagen del ticket QR' : ''}.`,
    cancelled: 'Sale cuando la cita se cancela.',
  }[kind];
  const fields = TEMPLATE_FIELDS.filter((f) => !f.kinds || f.kinds.includes(kind));
  const showActor = (kind === 'rescheduled' || kind === 'cancelled') && !custom && !dirty;

  function setDraft(value) {
    setDrafts((d) => ({ ...d, [kind]: value }));
  }

  /** Puts {campo} where the cursor is (or at the end) and keeps the cursor after it. */
  function insertField(key) {
    const token = `{${key}}`;
    const el = textareaRef.current;
    const start = el ? el.selectionStart : draft.length;
    const end = el ? el.selectionEnd : draft.length;
    setDraft(draft.slice(0, start) + token + draft.slice(end));
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function save() {
    if (tooLong) return;
    onChange('templates', { ...stored, [kind]: storedValue(kind, draft) });
  }

  function restore() {
    setDraft(DEFAULT_TEMPLATES[kind]);
    if (custom) onChange('templates', { ...stored, [kind]: '' });
  }

  const bubbleAt = kind === 'reminder' ? formatTime(fromMinutes(toMinutes(SAMPLE_APPOINTMENT.timeSlot) - lead)) : formatTime('11:24');

  return (
    <ConfigCard
      id="plantillas"
      icon={MessageSquareText}
      title="Textos de los mensajes"
      description="Escribe cada mensaje a tu manera. Abajo ves cómo le llega a la clienta con una cita de ejemplo."
      aside={custom ? <Badge tone="accent">Personalizado</Badge> : null}
      delay={delay}
      className={className}
    >
      <Segmented options={TABS} value={kind} onChange={setKind} ariaLabel="Mensaje a editar" />

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone={enabled ? 'success' : 'neutral'}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          {enabled ? 'Se envía' : 'Apagado'}
        </Badge>
        <p className="min-w-0 flex-1 text-sm text-ink-2">{when}</p>
      </div>

      <div className="mt-4">
        <label htmlFor="plantilla-texto" className="field-label">
          Texto del mensaje
        </label>
        <Textarea
          id="plantilla-texto"
          ref={textareaRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={10}
          spellCheck
          aria-describedby="plantilla-ayuda plantilla-contador"
          aria-invalid={tooLong || undefined}
          className="font-mono text-[13px] leading-relaxed"
        />
        <div className="mt-1.5 flex flex-wrap items-start justify-between gap-2">
          <p id="plantilla-ayuda" className="field-hint !mt-0 min-w-0 flex-1">
            *negrita* · _cursiva_ · ~tachado~. Toca un dato para ponerlo donde está el cursor.
          </p>
          <p id="plantilla-contador" className={`text-xs tabular-nums ${tooLong ? 'font-semibold text-danger' : 'text-ink-3'}`}>
            {draft.trim().length}/{TEMPLATE_MAX_CHARS}
          </p>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Datos que puedes poner en el mensaje">
          {fields.map((f) => (
            <button
              key={f.key}
              type="button"
              title={f.hint}
              onClick={() => insertField(f.key)}
              className="inline-flex min-h-[36px] items-center rounded-full border border-line bg-white/70 px-3 text-xs font-semibold text-primary-ink transition hover:border-primary/30 hover:bg-primary-soft"
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button icon={Save} onClick={save} disabled={!dirty || tooLong}>
            Guardar texto
          </Button>
          <Button variant="secondary" icon={RotateCcw} onClick={restore} disabled={!custom && !dirty}>
            Volver al original
          </Button>
        </div>
      </div>

      {showActor ? (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Lo hizo</p>
          <Segmented options={ACTORS} value={actor} onChange={setActor} ariaLabel="Quién hizo el cambio" className="!p-0.5" />
        </div>
      ) : null}

      <figure className="mt-4 overflow-hidden rounded-2xl shadow-glass" aria-label={`Vista previa: ${TABS.find((t) => t.value === kind)?.label}`}>
        <div className="flex items-center gap-2.5 bg-[#008069] px-3 py-2.5 text-white">
          <BrandLogo src={logoUrl} name={businessName} size={34} className="!ring-white/40" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">{businessName}</p>
            <p className="text-xs text-white/90">en línea</p>
          </div>
        </div>
        <ChatBubble text={text} time={bubbleAt} side="in" className="!rounded-none" />
      </figure>
    </ConfigCard>
  );
}
