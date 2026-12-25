'use client';

import { Suspense } from 'react';
import { LoyaltyTabs } from '@/components/admin/loyalty/LoyaltyTabs';
import { TicketsBoard } from '@/components/admin/loyalty/TicketsBoard';
import { PageHeader } from '@/components/ui/Controls';
import { LoadingState } from '@/components/ui/States';

export default function TicketsPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader eyebrow="Fidelidad" title="Tickets dorados" description="Los premios que ya ganaron: envíalos, márcalos como usados o anúlalos." />
      </div>
      <LoyaltyTabs />
      {/* useSearchParams (?codigo=) needs a Suspense boundary. */}
      <Suspense fallback={<LoadingState />}>
        <TicketsBoard />
      </Suspense>
    </div>
  );
}
