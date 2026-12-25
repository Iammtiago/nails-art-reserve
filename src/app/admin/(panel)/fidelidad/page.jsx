'use client';

import { LoyaltyBoard } from '@/components/admin/loyalty/LoyaltyBoard';
import { LoyaltyTabs } from '@/components/admin/loyalty/LoyaltyTabs';
import { PageHeader } from '@/components/ui/Controls';

export default function FidelidadPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader eyebrow="Fidelidad" title="Tarjetas de pinturas" description="Se llenan con visitas, con volver pronto y con clientas recomendadas. Los premios se entregan con un ticket dorado." />
      </div>
      <LoyaltyTabs />
      <LoyaltyBoard />
    </div>
  );
}
