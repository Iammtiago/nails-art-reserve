'use client';

import { UserPlus, X } from 'lucide-react';
import { useState } from 'react';
import { apiDelete, apiPost } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { AddParticipant } from '@/components/admin/raffles/AddParticipant';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';

const STATUS = { came: ['success', 'Ya vino'], pending: ['neutral', 'Aún no viene'], before: ['warning', 'Ya era clienta'] };

/** Clients who came because she recommended them. Each one belongs to a single friend. */
export function Referrals({ clientId, referrals, onChanged }) {
  const { handleError } = useAdmin();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState('');

  // The list and the bottles show the change: no toast, it would cover them.
  async function run(id, call) {
    setBusy(id);
    try {
      onChanged(await call());
    } catch (error) {
      handleError(error);
    } finally {
      setBusy('');
    }
  }

  return (
    <section aria-labelledby="recomendadas" className="mt-5">
      <div className="flex items-center justify-between gap-3">
        <h3 id="recomendadas" className="font-sans text-sm font-semibold text-ink">
          Clientas que recomendó <span className="font-normal text-ink-3">· {referrals.length}</span>
        </h3>
        {adding ? null : (
          <Button size="sm" variant="soft" icon={UserPlus} onClick={() => setAdding(true)}>
            Agregar
          </Button>
        )}
      </div>
      {adding ? (
        <AddParticipant
          entries={[{ clientId }, ...referrals]}
          presentLabel="Ya está"
          busy={busy}
          onClose={() => setAdding(false)}
          onAdd={(client) => run(client.id, () => apiPost(`/api/admin/loyalty/${clientId}/referrals`, { clientId: client.id }))}
        />
      ) : null}
      {referrals.length ? (
        <ul className="mt-1 divide-y divide-line/60">
          {referrals.map((r) => (
            <li key={r.clientId} className="flex items-center gap-2 py-1">
              <p className="min-w-0 flex-1 truncate text-sm text-ink">{r.name}</p>
              <Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge>
              <IconButton
                icon={X}
                label={`Quitar a ${r.name} de sus recomendadas`}
                disabled={Boolean(busy)}
                onClick={() => run(r.clientId, () => apiDelete(`/api/admin/loyalty/${clientId}/referrals/${r.clientId}`))}
              />
            </li>
          ))}
        </ul>
      ) : adding ? null : (
        <p className="mt-1 text-sm text-ink-2">Ninguna todavía.</p>
      )}
    </section>
  );
}
