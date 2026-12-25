'use client';

import { FlaskConical } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Badge } from '@/components/ui/Badge';

const TABS = [
  { href: '/admin/fidelidad', label: 'Tarjetas' },
  { href: '/admin/fidelidad/tickets', label: 'Tickets' },
  { href: '/admin/fidelidad/sorteos', label: 'Sorteos' },
];

/** Tabs of the section and the note that it is still a beta only the team sees. */
export function LoyaltyTabs() {
  const pathname = usePathname();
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
              className={`flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-3 text-sm sm:px-5 font-semibold transition ${
                active ? 'bg-surface text-primary-ink shadow-glass' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      <p className="flex items-center gap-2 text-sm text-ink-2">
        <Badge tone="accent">
          <FlaskConical aria-hidden="true" className="h-3.5 w-3.5" />
          Beta
        </Badge>
        Solo la ve tu equipo. Nada se envía solo: los tickets los mandas tú.
      </p>
    </div>
  );
}
