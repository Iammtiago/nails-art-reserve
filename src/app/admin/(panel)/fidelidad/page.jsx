'use client';

import { LoyaltyBoard } from '@/components/admin/loyalty/LoyaltyBoard';
import { LoyaltyTabs } from '@/components/admin/loyalty/LoyaltyTabs';
import { PageHeader } from '@/components/ui/Controls';

export default function FidelidadPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader eyebrow="Fidelidad" title="Tarjetas de pinturas" description="Cada visita atendida llena una pintura. Al completar la tarjeta, la clienta recibe su regalo." />
      </div>
      <LoyaltyTabs />
      <LoyaltyBoard />
    </div>
  );
}
