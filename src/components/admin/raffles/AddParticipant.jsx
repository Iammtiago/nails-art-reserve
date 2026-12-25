'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { apiGet } from '@/lib/api';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { PhoneText } from '@/components/admin/clients/ClientBits';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';

/** Finds a client of the directory and adds her by hand (to a raffle, or as recommended by a friend). */
export function AddParticipant({ entries, busy, onAdd, onClose, presentLabel = 'Ya participa' }) {
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const { data, error, loading } = useAsync((signal) => (q ? apiGet('/api/admin/clients', { q, limit: 6 }, { signal }) : Promise.resolve(null)), [q]);
  const present = new Set(entries.map((e) => e.clientId));

  let results = null;
  if (error) results = <p className="text-sm text-danger">No pudimos buscar. Intenta de nuevo.</p>;
  else if (q && loading && !data) results = <p className="text-sm text-ink-2">Buscando…</p>;
  else if (q && data && !data.items.length) results = <p className="text-sm text-ink-2">Sin coincidencias en el directorio.</p>;
  else if (q && data) {
    results = (
      <ul className="divide-y divide-line/60">
        {data.items.map((client) => (
          <li key={client.id} className="flex items-center gap-3 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">{client.name}</p>
              <PhoneText phone={client.phone} className="text-xs text-ink-3" />
            </div>
            {present.has(client.id) ? (
              <span className="shrink-0 text-xs font-semibold text-success">{presentLabel}</span>
            ) : (
              <Button size="sm" variant="soft" icon={Plus} loading={busy === client.id} disabled={Boolean(busy)} onClick={() => onAdd(client)} aria-label={`Agregar a ${client.name}`}>
                Agregar
              </Button>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="mt-3 rounded-2xl bg-primary-soft/60 p-4">
      <Field label="Buscar en el directorio">
        {(p) => <Input {...p} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nombre o teléfono" autoComplete="off" maxLength={60} autoFocus />}
      </Field>
      <div className="mt-3" aria-live="polite">
        {results}
      </div>
      <Button variant="ghost" size="sm" onClick={onClose} className="mt-2">
        Listo
      </Button>
    </div>
  );
}
