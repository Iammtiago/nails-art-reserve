'use client';

import { Minus, Plus } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';

/** Whole number with − and + (44 px each). `format` changes how the value reads («+2»). */
export function Stepper({ id, value, min, max, onChange, label, format = String, ...aria }) {
  const step = (by) => {
    let next = value + by;
    // Zero means nothing on a signed stepper (min < 0): jump over it.
    if (next === 0 && min < 0) next += by;
    onChange(Math.min(max, Math.max(min, next)));
  };
  return (
    <div className="flex items-center gap-2">
      <IconButton icon={Minus} label={`Menos ${label}`} variant="secondary" onClick={() => step(-1)} disabled={value <= min} />
      <output id={id} aria-describedby={aria['aria-describedby']} aria-live="polite" className="min-w-[3.5rem] text-center font-display text-2xl font-semibold tabular-nums text-ink">
        {format(value)}
      </output>
      <IconButton icon={Plus} label={`Más ${label}`} variant="secondary" onClick={() => step(1)} disabled={value >= max} />
    </div>
  );
}
