'use client';

import { Trophy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

const SPIN_MS = 2600;

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The show of the draw. The winner was already chosen by the server: names only run past here
 * and slow down until hers. With reduced motion it goes straight to the result.
 */
export function DrawStage({ names, winners, onDone }) {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(reducedMotion);
  // Up to 40 names spread over the list are plenty for the eye.
  const reel = useMemo(() => {
    const step = Math.max(1, Math.floor(names.length / 40));
    return names.filter((_, i) => i % step === 0).slice(0, 40);
  }, [names]);

  useEffect(() => {
    if (done) return undefined;
    const started = performance.now();
    let timer;
    const tick = () => {
      const progress = (performance.now() - started) / SPIN_MS;
      if (progress >= 1) {
        setDone(true);
        return;
      }
      setIndex((i) => i + 1);
      timer = setTimeout(tick, 55 + 260 * progress ** 3);
    };
    tick();
    return () => clearTimeout(timer);
  }, [done]);

  return (
    <div className="glass-deep overflow-hidden px-5 py-8 text-center" role="status" aria-live="polite" aria-busy={!done}>
      <div className="tile-on-deep mx-auto h-14 w-14">
        <Trophy aria-hidden="true" className="h-7 w-7" />
      </div>
      {done ? (
        <div className="enter">
          <p className="text-on-deep-accent mt-4 text-xs font-semibold uppercase tracking-[0.14em]">{winners.length === 1 ? '¡Tenemos ganadora!' : '¡Tenemos ganadoras!'}</p>
          <ul className="mt-2 space-y-1">
            {winners.map((w) => (
              <li key={w.clientId} className="font-display text-2xl font-semibold leading-tight text-white sm:text-3xl">
                {w.name}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-light mt-6" onClick={onDone}>
            Ver el resultado
          </button>
        </div>
      ) : (
        <>
          <p className="text-on-deep-2 mt-4 text-sm">Eligiendo al azar…</p>
          <p aria-hidden="true" className="mt-2 truncate font-display text-2xl font-semibold leading-tight text-white sm:text-3xl">
            {reel[index % reel.length]}
          </p>
        </>
      )}
    </div>
  );
}
