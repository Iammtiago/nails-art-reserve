'use client';

import Link from 'next/link';
import { ClientsDirectory } from '@/components/admin/clients/ClientsDirectory';
import { PolishIcon } from '@/components/admin/loyalty/PolishCard';
import { Badge } from '@/components/ui/Badge';
import { PageHeader } from '@/components/ui/Controls';

export default function ClientesPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader
          eyebrow="Directorio"
          title="Clientes"
          description="Toca una clienta para ver su historial y su próxima cita, y agendarle o reagendarle."
          actions={
            <Link href="/admin/fidelidad" className="btn btn-soft w-full sm:w-auto lg:hidden">
              <PolishIcon aria-hidden="true" className="h-5 w-5" />
              Fidelidad y sorteos
              <Badge tone="accent">Beta</Badge>
            </Link>
          }
        />
      </div>
      <ClientsDirectory />
    </div>
  );
}
