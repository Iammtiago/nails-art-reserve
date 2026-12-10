'use client';

import { ChevronRight, MessageCircle, Sparkles } from 'lucide-react';
import { formatDuration } from '@shared/format.js';
import { whatsappLink } from '@shared/whatsapp.js';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';

// Arrow keys move focus between options; Enter/Space chooses (choosing advances the wizard).
function handleRadioKeys(event) {
  const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const options = [...event.currentTarget.querySelectorAll('[role="radio"]')];
  const index = options.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  let next = index;
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % options.length;
  if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index - 1 + options.length) % options.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = options.length - 1;
  options[next].focus();
}

function ServiceOption({ service, checked, focusable, onSelect }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={focusable ? 0 : -1}
      onClick={() => onSelect(service)}
      className={`group flex min-h-[56px] w-full items-center gap-4 border-b px-3 py-3.5 text-left transition-colors duration-200 hover:bg-primary-soft/60 ${
        checked ? 'border-accent bg-accent-soft' : 'border-ink/10'
      }`}
    >
      <span className="min-w-0 flex-1 font-display text-[1.12rem] leading-snug text-ink">{service.name}</span>
      <span className="shrink-0 text-sm tabular-nums text-ink-2">{formatDuration(service.durationMinutes)}</span>
      <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-ink-3 transition group-hover:translate-x-0.5 group-hover:text-primary-ink" />
    </button>
  );
}

export function ServiceStep({ services, selectedKey, onSelect, headingRef, phone }) {
  const list = services || [];
  const hasSelected = list.some((s) => s.key === selectedKey);

  return (
    <div>
      <h3 ref={headingRef} tabIndex={-1} id="step-service-title" className="section-title outline-none">
        Elige tu servicio
      </h3>
      <p className="mt-1 text-sm text-ink-2">Te mostraremos los días y las horas libres para ese servicio.</p>

      {list.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="Aún no hay servicios disponibles"
          description="Escríbenos por WhatsApp y te ayudamos a agendar tu cita."
          action={
            phone ? (
              <Button variant="whatsapp" icon={MessageCircle} href={whatsappLink(phone)} target="_blank" rel="noopener noreferrer">
                Escribir por WhatsApp
              </Button>
            ) : null
          }
        />
      ) : (
        <div role="radiogroup" aria-labelledby="step-service-title" className="mt-5 border-t border-ink/10" onKeyDown={handleRadioKeys}>
          {list.map((service, index) => (
            <ServiceOption
              key={service.key}
              service={service}
              checked={service.key === selectedKey}
              focusable={hasSelected ? service.key === selectedKey : index === 0}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}
