'use client';

import { CheckCircle2 } from 'lucide-react';
import { formatTime } from '@shared/format.js';
import {
  FALLBACK_EARLIEST,
  REMINDER_MINUTES_OPTIONS,
  REMINDER_TIME_OPTIONS,
  SAME_DAY_OPTIONS,
  humanizeMinutes,
  sameDayLead,
} from '@shared/whatsapp-messages.js';
import { Segmented } from '@/components/ui/Controls';
import { Field, Select } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';

const MODES = [
  { value: 'eveningBefore', label: 'La noche anterior' },
  { value: 'before', label: 'Un rato antes' },
];

/** «1 hora antes», «12 horas antes», «1 día antes». */
function minutesLabel(value) {
  return value === 1440 ? '1 día antes' : `${humanizeMinutes(value)} antes`;
}

/** Short, for the narrow «Reservó después de esa hora» select: «1 h 30 min antes». */
function shortLabel(value) {
  const h = Math.floor(value / 60);
  const m = value % 60;
  if (!h) return `${m} min antes`;
  if (!m) return `${h} ${h === 1 ? 'hora' : 'horas'} antes`;
  return `${h} h ${m} min antes`;
}

/** «Guardando…» / «Cambios guardados» for settings that save on their own. */
export function SaveStatus({ status }) {
  return (
    <p aria-live="polite" className="flex min-h-[20px] items-center gap-1.5 text-xs font-medium text-ink-3">
      {status === 'saving' ? (
        <>
          <Spinner className="h-3.5 w-3.5" />
          Guardando…
        </>
      ) : status === 'saved' ? (
        <>
          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-success" />
          Cambios guardados
        </>
      ) : null}
    </p>
  );
}

/**
 * When the reminder goes out: the evening before at an hour (and, if she books after it, some time
 * before on the day itself), or some time before the start.
 * Used in WhatsApp («Mensajes automáticos») and in Configuración. Each choice saves on its own.
 */
export function ReminderTiming({ prefs, onChange, disabled = false }) {
  const minutes = Number(prefs.reminderMinutes);
  const known = REMINDER_MINUTES_OPTIONS.includes(minutes);
  const mode = prefs.reminderMode === 'before' ? 'before' : 'eveningBefore';
  const sameDay = sameDayLead(prefs);

  return (
    <div className={`space-y-3 rounded-2xl border border-line bg-white/50 p-3 ${disabled ? 'opacity-60' : ''}`}>
      <p className="field-label !mb-0">¿Cuándo le llega?</p>
      <Segmented options={MODES} value={mode} onChange={(value) => !disabled && onChange('reminderMode', value)} ariaLabel="Cuándo sale el recordatorio" />
      {mode === 'eveningBefore' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cita de mañana: hora del aviso" hint="Sale la noche anterior a esta hora.">
            {(p) => (
              <Select {...p} value={prefs.reminderTime} disabled={disabled} onChange={(event) => onChange('reminderTime', event.target.value)}>
                {REMINDER_TIME_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {formatTime(value)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Reservó después de esa hora"
            hint={`Le llega ese día, ${humanizeMinutes(sameDay)} antes (nunca antes de las ${formatTime(FALLBACK_EARLIEST)}). Si la confirmación ya le llegó esa noche, no recibe otro.`}
          >
            {(p) => (
              <Select {...p} value={sameDay} disabled={disabled} onChange={(event) => onChange('reminderMinutes', Number(event.target.value))}>
                {SAME_DAY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {shortLabel(value)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      ) : (
        <Field label="¿Cuánto antes?" className="sm:max-w-xs">
          {(p) => (
            <Select {...p} value={minutes} disabled={disabled} onChange={(event) => onChange('reminderMinutes', Number(event.target.value))}>
              {known || !Number.isFinite(minutes) ? null : <option value={minutes}>{minutesLabel(minutes)}</option>}
              {REMINDER_MINUTES_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {minutesLabel(value)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
    </div>
  );
}
