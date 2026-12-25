'use client';

import { Gift, SearchX, Settings2, Sparkles, TicketCheck, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '@/lib/api';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { ClientAvatar, PhoneText } from '@/components/admin/clients/ClientBits';
import { ClientSearch } from '@/components/admin/clients/ClientSearch';
import { staggerDelay } from '@/components/admin/clients/clientUtils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Pagination, Segmented, Stat } from '@/components/ui/Controls';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { LoyaltyCardModal } from './LoyaltyCardModal';
import { boardStatus, cardStatus } from './loyaltyUtils';
import { PolishCard, PolishIcon } from './PolishCard';
import { RulesModal } from './RulesModal';

const PAGE_SIZE = 12;

function CardTile({ card, index, onOpen }) {
  return (
    <li className="enter min-w-0" style={staggerDelay(index)}>
      <article className="glass flex h-full flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <ClientAvatar name={card.name} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-sans text-base font-semibold text-ink">{card.name}</h3>
            <PhoneText phone={card.phone} className="text-sm text-ink-3" />
          </div>
          <p className="shrink-0 font-display text-2xl font-semibold leading-none text-ink">
            {card.filled}
            <span className="text-sm text-ink-3">/{card.required}</span>
          </p>
        </div>
        <PolishCard filled={card.filled} required={card.required} className="mx-auto max-w-[17rem]" />
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
          {card.hasPrize ? (
            <Badge tone="success">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              {cardStatus(card)}
            </Badge>
          ) : card.tickets ? (
            <Badge tone="accent">
              <TicketCheck aria-hidden="true" className="h-3.5 w-3.5" />
              Ticket activo
            </Badge>
          ) : (
            <p className="text-sm text-ink-2">{cardStatus(card)}</p>
          )}
          <Button size="sm" variant={card.hasPrize ? 'primary' : 'soft'} icon={card.hasPrize ? Gift : undefined} onClick={() => onOpen(card)} aria-label={`Ver la tarjeta de ${card.name}`}>
            {card.hasPrize ? 'Dar premio' : 'Ver tarjeta'}
          </Button>
        </div>
      </article>
    </li>
  );
}

/** Every client's card: figures, search, «Con premio» filter and the bottles of each one. */
export function LoyaltyBoard() {
  const { handleError } = useAdmin();
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');
  const [viewing, setViewing] = useState(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const q = useDebouncedValue(query.trim(), 250);
  // The page belongs to the search it was chosen for, so a new search starts on page 1.
  const scope = `${view}|${q}`;
  const [paging, setPaging] = useState({ scope, page: 1 });
  const page = paging.scope === scope ? paging.page : 1;

  const state = useAsync((signal) => apiGet('/api/admin/loyalty', { q, view, page, limit: PAGE_SIZE }, { signal }), [q, view, page]);
  const { data, error, loading } = state;
  const pending = Boolean(data) && (loading || query.trim() !== q);
  const refresh = () => state.reload({ silent: true });

  useEffect(() => {
    if (error) handleErrorRef.current(error);
  }, [error]);

  useEffect(() => {
    if (data && !data.items.length && data.total > 0 && page > 1) setPaging({ scope, page: data.pages });
  }, [data, page, scope]);

  let body;
  if (error && !data) {
    body = (
      <div className="glass enter">
        <ErrorState error={error} onRetry={() => state.reload()} />
      </div>
    );
  } else if (!data) {
    body = (
      <div className="glass enter">
        <LoadingState label="Cargando tarjetas…" />
      </div>
    );
  } else if (!data.items.length) {
    body = (
      <div className="glass enter">
        {q ? (
          <EmptyState
            icon={SearchX}
            title={`Sin resultados para «${q}»`}
            description="Prueba con otro nombre o con parte del número de teléfono."
            action={
              <Button variant="secondary" icon={X} onClick={() => setQuery('')}>
                Borrar búsqueda
              </Button>
            }
          />
        ) : view === 'ready' ? (
          <EmptyState icon={Gift} title="Nadie tiene premio todavía" description="Cuando una clienta junte sus pinturas o sus recomendadas aparecerá aquí." />
        ) : (
          <EmptyState icon={PolishIcon} title="Aún no hay clientas" description="Se agregan solas cuando alguien reserva." />
        )}
      </div>
    );
  } else {
    body = (
      <div aria-busy={pending || undefined} className={`transition-opacity duration-200 ${pending ? 'opacity-60' : ''}`}>
        <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {data.items.map((card, i) => (
            <CardTile key={card.id} card={card} index={i} onOpen={setViewing} />
          ))}
        </ul>
        <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(next) => setPaging({ scope, page: next })} />
      </div>
    );
  }

  const rules = data?.rules;
  const summary = data?.summary;
  return (
    <>
      <div className="enter mb-4 grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_1.4fr] lg:gap-4">
        <Stat label="Con premio" value={summary?.ready ?? '—'} hint="por entregar" icon={Gift} featured />
        <Stat label="Con pinturas" value={summary?.active ?? '—'} hint={summary ? `de ${summary.clients} en el directorio` : ''} icon={Users} />
        <div className="glass col-span-2 flex items-center gap-3 p-4 lg:col-span-1">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Premios</p>
            {rules ? (
              <ul className="text-sm text-ink">
                {rules.prizes.map((prize) => (
                  <li key={prize.at} className="truncate">
                    <span className="font-bold tabular-nums text-accent-ink">{prize.at}</span> · {prize.reward}
                  </li>
                ))}
              </ul>
            ) : (
              '—'
            )}
          </div>
          <Button variant="secondary" size="sm" icon={Settings2} onClick={() => setRulesOpen(true)} disabled={!rules}>
            Reglas
          </Button>
        </div>
      </div>
      <Segmented
        ariaLabel="Filtrar tarjetas"
        options={[
          { value: 'all', label: 'Todas' },
          { value: 'ready', label: 'Con premio', count: summary?.ready },
        ]}
        value={view}
        onChange={setView}
        className="mb-3 w-fit max-w-full"
      />
      <ClientSearch value={query} onChange={setQuery} busy={pending} status={boardStatus({ data, loading, pending, q, view })} />
      {body}
      <LoyaltyCardModal key={viewing?.id} client={viewing} onClose={() => setViewing(null)} onChanged={refresh} />
      <RulesModal open={rulesOpen} rules={rules} onClose={() => setRulesOpen(false)} onSaved={refresh} />
    </>
  );
}
