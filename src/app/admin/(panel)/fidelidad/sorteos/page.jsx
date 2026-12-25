'use client';

import { LoyaltyTabs } from '@/components/admin/loyalty/LoyaltyTabs';
import { RafflesBoard } from '@/components/admin/raffles/RafflesBoard';
import { PageHeader } from '@/components/ui/Controls';

export default function SorteosPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader eyebrow="Fidelidad" title="Sorteos" description="Crea un sorteo y participan solas las clientas que vinieron en esas fechas." />
      </div>
      <LoyaltyTabs />
      <RafflesBoard />
    </div>
  );
}
