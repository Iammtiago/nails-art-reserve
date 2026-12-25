'use client';

import { useId } from 'react';

// The loyalty card drawn as polish bottles: each visit fills one. A single SVG per card keeps a
// list of twenty of them light. Colors mix the palette from Settings with a rose, so the shades
// go from lilac to magenta and follow the salon's colors.

const CELL_W = 44;
const CELL_H = 72;
const SHADES = [
  'var(--color-accent)',
  'color-mix(in srgb, var(--color-accent) 62%, #e84a9b)',
  'color-mix(in srgb, var(--color-secondary) 55%, #e84a9b)',
  'color-mix(in srgb, var(--color-primary) 72%, #c02a7a)',
  'color-mix(in srgb, var(--color-secondary) 70%, var(--color-accent))',
];
// Body of the bottle, in its own 44 × 72 cell.
const BODY = 'M14 31h16c6.6 0 10 4 10 10v19c0 5-3.2 8-8 8H12c-4.8 0-8-3-8-8V41c0-6 3.4-10 10-10Z';

/** Two rows for a normal card (5 + 5), three for the longest ones. */
export function polishColumns(count) {
  if (count <= 6) return count;
  return Math.ceil(count / (count <= 14 ? 2 : 3));
}

function Bottle({ index, columns, full, isNew, clipId }) {
  const shade = SHADES[index % SHADES.length];
  return (
    <g transform={`translate(${(index % columns) * CELL_W} ${Math.floor(index / columns) * CELL_H})`}>
      <rect x="15" y="3" width="14" height="23" rx="4" style={{ fill: full ? 'var(--color-text)' : 'var(--color-text-3)', opacity: full ? 1 : 0.38 }} />
      <rect x="18" y="6" width="2.5" height="16" rx="1.25" fill="#fff" opacity="0.35" />
      <rect x="16.5" y="25" width="11" height="8" rx="1.5" style={{ fill: 'var(--color-surface)', stroke: 'var(--color-text-3)' }} strokeWidth="1.2" opacity={full ? 1 : 0.7} />
      <path d={BODY} style={{ fill: 'var(--color-surface)' }} />
      {full ? (
        <g clipPath={`url(#${clipId})`}>
          <g className="polish-fill" style={{ animationDelay: `${isNew ? 120 : Math.min(index * 55, 600)}ms` }}>
            <path d="M-8 35c6-4 12-4 18 0s12 4 18 0 12-4 24 0v40H-8Z" style={{ fill: shade }} />
            <path d="M-8 35c6-4 12-4 18 0s12 4 18 0 12-4 24 0v3c-12-4-18-4-24 0s-12 4-18 0-12-4-18 0Z" fill="#fff" opacity="0.28" />
          </g>
        </g>
      ) : null}
      <path
        d={BODY}
        fill="none"
        style={{ stroke: full ? `color-mix(in srgb, ${shade} 70%, var(--color-text))` : 'var(--color-text-3)' }}
        strokeWidth="1.6"
        strokeDasharray={full ? undefined : '3 3'}
        opacity={full ? 1 : 0.75}
      />
      <path d="M9 45v13" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity={full ? 0.6 : 0.9} />
    </g>
  );
}

/** <PolishCard filled={7} required={10} /> reads «7 de 10 pinturas». */
export function PolishCard({ filled, required, className = '' }) {
  const clipId = `polish${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const columns = polishColumns(required);
  const rows = Math.ceil(required / columns);
  return (
    <svg
      viewBox={`0 0 ${columns * CELL_W} ${rows * CELL_H}`}
      role="img"
      aria-label={`${filled} de ${required} pinturas llenas`}
      className={`block h-auto w-full ${className}`}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={BODY} />
        </clipPath>
      </defs>
      {Array.from({ length: required }, (_, i) => (
        // The key changes when a bottle fills, so its color rises again.
        <Bottle key={`${i}-${i < filled}`} index={i} columns={columns} full={i < filled} isNew={i === filled - 1} clipId={clipId} />
      ))}
    </svg>
  );
}

/** Static little bottle for empty states and headings (same signature as a lucide icon). */
export function PolishIcon({ className = '', ...props }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} {...props}>
      <path d="M10 2h4a1 1 0 0 1 1 1v6H9V3a1 1 0 0 1 1-1Z" />
      <path d="M8.5 9h7c2.5 1 3.5 2.5 3.5 5v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5c0-2.5 1-4 3.5-5Z" />
      <path d="M5 15c2.3-1.3 4.7-1.3 7 0s4.7 1.3 7 0" />
    </svg>
  );
}
