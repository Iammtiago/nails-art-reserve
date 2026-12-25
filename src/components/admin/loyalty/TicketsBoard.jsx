'use client';

import { SearchX, Ticket, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { pluralize } from '@shared/format.js';
import { GOLD_CODE_REGEX, cleanGoldCode, formatGoldCode } from '@shared/loyalty.js';
import { ApiError, apiGet } from '@/lib/api';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { ClientSearch } from '@/components/admin/clients/ClientSearch';
import { staggerDelay } from '@/components/admin/clients/clientUtils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Pagination, Segmented } from '@/components/ui/Controls';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { GoldTicketModal } from './GoldTicketModal';
import { TICKET_PHASES, ticketTiming } from './loyaltyUtils';

const PAGE_SIZE = 12;
const EMPTY = {
  active: ['No hay tickets activos', 'Cuando una clienta gane un premio, crea su ticket desde su tarjeta.'],
  used: ['Nadie ha usado un ticket todavía', 'Al marcar uno como usado aparecerá aquí.'],
  expired: ['Ningún ticket vencido', 'Aquí verás los que pasaron de fecha sin usarse.'],
  all: ['Aún no hay tickets dorados', 'Cuando una clienta gane un premio, crea su ticket desde su tarjeta.'],
};

function TicketTile({ ticket, index, onOpen }) {
  const phase = TICKET_PHASES[ticket.phase];
  return (
    <li className="enter min-w-0" style={staggerDelay(index)}>
      <button type="button" onClick={() => onOpen(ticket)} className="glass flex h-full w-full overflow-hidden text-left transition hover:-translate-y-0.5">
        <span
          aria-hidden="true"
          className={`grid w-14 shrink-0 place-items-center bg-[linear-gradient(135deg,#fff1bf,#f3cf6a_35%,#e0ae43_75%,#f8dc8a)] text-[#5e3b0c] ${ticket.phase === 'active' || ticket.phase === 'scheduled' ? '' : 'opacity-40 grayscale'}`}
        >
          <Ticket className="h-6 w-6 -rotate-45" />
        </span>
        <span className="min-w-0 flex-1 p-4">
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0 truncate text-base font-semibold text-ink">{ticket.name}</span>
            <Badge tone={phase.tone} className="shrink-0">
              {phase.label}
            </Badge>
          </span>
          <span className="mt-0.5 line-clamp-2 block text-sm text-ink-2">{ticket.reward}</span>
          <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-xs text-ink-3">
            <span>{ticketTiming(ticket)}</span>
            <span className="font-mono font-semibold tracking-wider">{formatGoldCode(ticket.code)}</span>
          </span>
        </span>
      </button>
    </li>
  );
}

/** Golden tickets by state, with search by client or code. ?codigo= (their QR) opens one directly. */
export function TicketsBoard() {
  const { handleError } = useAdmin();
  const toast = useToast();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState('');
  const [view, setView] = useState('active');
  const [viewing, setViewing] = useState(null);
  const q = useDebouncedValue(query.trim(), 250);
  // The page belongs to the search it was chosen for, so a new search starts on page 1.
  const scope = `${view}|${q}`;
  const [paging, setPaging] = useState({ scope, page: 1 });
  const page = paging.scope === scope ? paging.page : 1;
  const state = useAsync((signal) => apiGet('/api/admin/loyalty/tickets', { q, view, page, limit: PAGE_SIZE }, { signal }), [q, view, page]);
  const { data, error, loading } = state;
  const pending = Boolean(data) && (loading || query.trim() !== q);

  const latest = useRef({});
  latest.current = { handleError, toast };
  useEffect(() => {
    if (error) latest.current.handleError(error);
  }, [error]);

  useEffect(() => {
    if (data && !data.items.length && data.total > 0 && page > 1) setPaging({ scope, page: data.pages });
  }, [data, page, scope]);

  // From the QR of a ticket: open it once, then clean the URL.
  const codeParam = searchParams.get('codigo');
  useEffect(() => {
    if (codeParam === null) return;
    const code = cleanGoldCode(codeParam);
    const missing = () => latest.current.toast.error('No encontramos ese ticket dorado.');
    if (GOLD_CODE_REGEX.test(code)) {
      apiGet(`/api/admin/loyalty/tickets/${code}`)
        .then(({ ticket }) => setViewing(ticket))
        .catch((err) => (err instanceof ApiError && err.status === 404 ? missing() : latest.current.handleError(err)));
    } else missing();
    window.history.replaceState(null, '', window.location.pathname);
  }, [codeParam]);

  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={() => state.reload()} />;
  else if (!data) body = <LoadingState label="Cargando tickets…" />;
  else if (!data.items.length && q) {
    body = (
      <EmptyState
        icon={SearchX}
        title={`Sin resultados para «${q}»`}
        description={view === 'all' ? 'Prueba con otro nombre o revisa el código.' : 'Puede estar en otro filtro.'}
        action={
          view === 'all' ? (
            <Button variant="secondary" icon={X} onClick={() => setQuery('')}>
              Borrar búsqueda
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setView('all')}>
              Buscar en todos
            </Button>
          )
        }
      />
    );
  } else if (!data.items.length) body = <EmptyState icon={Ticket} title={EMPTY[view][0]} description={EMPTY[view][1]} />;

  const summary = data?.summary;
  return (
    <>
      <Segmented
        ariaLabel="Filtrar tickets"
        options={[
          { value: 'active', label: 'Activos', count: summary?.active },
          { value: 'used', label: 'Usados', count: summary?.used },
          { value: 'expired', label: 'Vencidos', count: summary?.expired },
          { value: 'all', label: 'Todos' },
        ]}
        value={view}
        onChange={setView}
        className="mb-3 w-fit max-w-full"
      />
      <ClientSearch
        label="Buscar ticket"
        placeholder="Clienta o código"
        value={query}
        onChange={setQuery}
        busy={pending}
        status={data?.total ? pluralize(data.total, 'ticket', 'tickets') : ''}
      />
      {body ? (
        <div className="glass enter">{body}</div>
      ) : (
        <div aria-busy={pending || undefined} className={`transition-opacity duration-200 ${pending ? 'opacity-60' : ''}`}>
          <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {data.items.map((ticket, i) => (
              <TicketTile key={ticket.id} ticket={ticket} index={i} onOpen={setViewing} />
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(next) => setPaging({ scope, page: next })} />
        </div>
      )}
      {viewing ? <GoldTicketModal key={viewing.code} ticket={viewing} onClose={() => setViewing(null)} onChanged={() => state.reload({ silent: true })} /> : null}
    </>
  );
}
