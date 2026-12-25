'use client';

import { FlaskConical } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { formatDateNumeric } from '@shared/format.js';
import { isLoyaltyDemo } from '@shared/loyalty.js';
import { apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { Badge } from '@/components/ui/Badge';

const TABS = [
  { href: '/admin/fidelidad', label: 'Tarjetas' },
  { href: '/admin/fidelidad/tickets', label: 'Tickets' },
  { href: '/admin/fidelidad/sorteos', label: 'Sorteos' },
];

/** What the team must know: the cards are a demo until the program starts. The raffles are not part of it. */
function noteFor(pathname, startsOn, demo) {
  if (pathname === '/admin/fidelidad/sorteos') return 'Solo los ve tu equipo. Nada se envía solo.';
  if (!demo) return `Cuenta desde el ${formatDateNumeric(startsOn)}. Nada se envía solo: los tickets los mandas tú.`;
  return `Prueba con confianza: nada de esto contará. ${startsOn ? `El ${formatDateNumeric(startsOn)} empieza el programa y todas arrancan` : 'Cuando empiece el programa, todas arrancarán'} en cero.`;
}

/** Tabs of the section and its note. */
export function LoyaltyTabs() {
  const pathname = usePathname();
  // The start day is only in the admin settings, never in the public ones.
  const settings = useAsync((signal) => apiGet('/api/admin/settings', null, { signal }), []).data?.settings;
  const startsOn = settings?.loyaltyStartsOn || '';
  const demo = isLoyaltyDemo(startsOn, settings?.now?.date || '');
  const isDemo = demo && pathname !== '/admin/fidelidad/sorteos';
  return (
    <div className="enter mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <nav aria-label="Fidelidad" className="flex w-full gap-1 rounded-2xl bg-primary-soft/80 p-1 sm:w-auto">
        {TABS.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-3 text-sm font-semibold sm:px-5 transition ${
                active ? 'bg-surface text-primary-ink shadow-glass' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <p className={`flex min-h-[40px] items-center gap-2 text-sm text-ink-2 ${settings ? '' : 'invisible'}`}>
        <Badge tone={isDemo ? 'warning' : 'accent'} className="shrink-0">
          <FlaskConical aria-hidden="true" className="h-3.5 w-3.5" />
          {isDemo ? 'Demo' : 'Beta'}
        </Badge>
        {settings ? noteFor(pathname, startsOn, demo) : null}
      </p>
    </div>
  );
}
