'use client';

import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarX,
  ChartColumn,
  Clock,
  Gauge,
  Globe,
  Scissors,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDuration, pluralize } from '@shared/format.js';
import { ApiError, apiGet } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useAdmin } from '@/components/admin/AdminContext';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { PageHeader, Segmented, Stat } from '@/components/ui/Controls';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { AiInsightsPanel } from './AiInsightsPanel';
import { BusiestDays, ClientsSplit, HourChart, ServiceBars, WeekdayChart } from './AnalyticsCharts';
import { RANGE_OPTIONS, countTrend, percent, periodText, pointsTrend, rangeOption } from './analyticsModel';

function TileSkeleton() {
  return (
    <div className="glass flex items-center gap-3 p-4" aria-hidden="true">
      <Skeleton className="h-11 w-11 shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-6 w-12" />
      </div>
    </div>
  );
}

function tiles(s) {
  const t = s.totals;
  const attendanceTrend = pointsTrend(s.trend.attendanceRate);
  return [
    { key: 'appointments', label: 'Citas', value: t.appointments, hint: countTrend(s.trend.appointments).text, icon: CalendarDays, featured: true },
    { key: 'attendance', label: 'Asistencia', value: percent(t.attendanceRate), hint: attendanceTrend.text, icon: CalendarCheck, tone: 'success' },
    { key: 'cancelled', label: 'Cancelaciones', value: percent(t.cancellationRate), hint: pluralize(t.cancelled, 'cancelada', 'canceladas'), icon: CalendarX, tone: t.cancellationRate > 0.2 ? 'danger' : 'brand' },
    { key: 'noShow', label: 'Sin asistencia', value: t.noShow, hint: 'Pasadas sin marcar «Asistió»', icon: UserX, tone: t.noShow > 0 ? 'danger' : 'brand' },
    { key: 'clients', label: 'Clientas nuevas', value: s.clients.new, hint: `De ${pluralize(s.clients.total, 'clienta', 'clientas')} con cita`, icon: UserPlus, tone: 'accent' },
    {
      key: 'lead',
      label: 'Reservan con',
      value: s.leadTime.averageDays === null ? '—' : `${String(s.leadTime.averageDays).replace('.', ',')} ${s.leadTime.averageDays === 1 ? 'día' : 'días'}`,
      hint: 'De anticipación, en promedio',
      icon: Clock,
    },
    { key: 'online', label: 'Reservas en línea', value: percent(s.sources.onlineShare), hint: `${s.sources.admin} desde el panel`, icon: Globe },
    {
      key: 'occupancy',
      label: 'Ocupación',
      value: percent(s.occupancy.rate),
      hint: s.occupancy.capacityMinutes ? `${formatDuration(s.occupancy.bookedMinutes)} de ${formatDuration(s.occupancy.capacityMinutes)}` : 'Sin horas abiertas',
      icon: Gauge,
    },
  ];
}

function DetailRow({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="flex min-w-0 items-center gap-2 text-sm text-ink-2">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-ink" />
        {label}
      </dt>
      <dd className="shrink-0 text-sm font-semibold tabular-nums text-ink">{value}</dd>
    </div>
  );
}

function Charts({ s }) {
  if (!s.totals.appointments) {
    return (
      <div className="glass enter">
        <EmptyState icon={ChartColumn} title="Aún no hay citas en este periodo" description="Cuando tus clientas reserven, aquí verás los días y horas con más movimiento." />
      </div>
    );
  }
  const lead = s.leadTime;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ConfigCard id="por-dia" icon={CalendarDays} title="Por día de la semana" description="Citas que no se cancelaron." delay={40}>
        <WeekdayChart days={s.byWeekday} />
      </ConfigCard>
      <ConfigCard id="por-hora" icon={Clock} title="Por hora de inicio" description="A qué hora empiezan las citas." delay={80}>
        <HourChart hours={s.byHour} />
      </ConfigCard>
      <ConfigCard id="por-servicio" icon={Scissors} title="Servicios" description="Cuántas veces se reservó cada uno (sin canceladas)." delay={120}>
        <ServiceBars services={s.byService} />
      </ConfigCard>
      <ConfigCard id="detalles" icon={Users} title="Clientas y agenda" description="Quién vuelve, cuándo reservan y los días más llenos." delay={160}>
        <div className="space-y-5">
          <ClientsSplit clients={s.clients} />
          <dl className="divide-y divide-line/70">
            <DetailRow icon={Clock} label="Reservan el mismo día" value={pluralize(lead.sameDay, 'cita', 'citas')} />
            <DetailRow icon={Clock} label="Con más de una semana" value={pluralize(lead.moreThanWeek, 'cita', 'citas')} />
            <DetailRow
              icon={CalendarClock}
              label="Reagendadas"
              value={`${s.reschedules.appointments} (${percent(s.reschedules.rate)})`}
            />
            <DetailRow icon={CalendarDays} label="Citas por delante" value={s.upcoming.appointments} />
          </dl>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">Días más llenos</p>
            <BusiestDays days={s.busiestDays} />
          </div>
        </div>
      </ConfigCard>
    </div>
  );
}

export function AnalyticsDashboard() {
  const { handleError } = useAdmin();
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;
  const [range, setRange] = useState('30d');

  const state = useAsync((signal) => apiGet('/api/admin/analytics', { range }, { signal }), [range]);

  useEffect(() => {
    if (state.error instanceof ApiError && state.error.status === 401) handleErrorRef.current(state.error);
  }, [state.error]);

  // Figures of another period stay on screen (faded) until the new ones arrive.
  const s = state.data;
  const stale = Boolean(s && s.range !== range);
  const option = rangeOption(range);

  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="enter">
        <PageHeader
          eyebrow="Estadísticas"
          title="Análisis"
          description="Cómo le va a tu negocio: citas, asistencia, días y horas con más movimiento, y recomendaciones con IA."
          actions={<Segmented ariaLabel="Periodo" options={RANGE_OPTIONS.map(({ value, label }) => ({ value, label }))} value={range} onChange={setRange} />}
        />
      </div>

      {state.error && !s ? (
        <div className="glass enter">
          <ErrorState error={state.error} onRetry={() => state.reload()} />
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${stale ? 'opacity-60' : ''}`} aria-busy={state.loading || undefined}>
          <p className="text-sm text-ink-2" aria-live="polite">
            {s && !stale ? (
              <>
                <strong className="font-semibold text-ink">{periodText(s.period)}</strong> · comparado con {option.previous}
              </>
            ) : (
              'Cargando las cifras del periodo…'
            )}
          </p>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {s
              ? tiles(s).map((tile, index) => (
                  <div key={tile.key} className="enter min-w-0 [&>*]:h-full" style={{ animationDelay: `${index * 40}ms` }}>
                    <Stat label={tile.label} value={tile.value} hint={tile.hint} icon={tile.icon} tone={tile.tone} featured={tile.featured} />
                  </div>
                ))
              : Array.from({ length: 8 }, (_, i) => <TileSkeleton key={i} />)}
          </div>

          {/* Both follow the figures on screen (s.range), not the period being loaded. */}
          {s ? <AiInsightsPanel range={s.range} hasData={s.totals.appointments > 0} /> : null}
          {s ? <Charts s={s} /> : null}
        </div>
      )}
    </div>
  );
}
