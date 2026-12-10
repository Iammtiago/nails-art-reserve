'use client';

import { AlertCircle, Hourglass, Lightbulb, RotateCw, Server, ShieldCheck, Sparkles, Target, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, apiGet, apiPost, errorMessage } from '@/lib/api';
import { useAdmin } from '@/components/admin/AdminContext';
import { ConfigCard } from '@/components/admin/config/ConfigCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/States';
import { PRIORITY_LABELS, PRIORITY_TONES, generatedText, rangeOption } from './analyticsModel';

function NotConfigured() {
  return (
    <div className="space-y-3 text-sm text-ink-2">
      <p>
        El análisis con IA usa <strong className="text-ink">Google Gemini</strong> (plan gratuito). Todavía no está activado en este sistema; tus
        estadísticas de arriba funcionan igual.
      </p>
      <div className="rounded-2xl bg-secondary-soft/70 p-4">
        <p className="flex items-center gap-2 font-semibold text-ink">
          <Server aria-hidden="true" className="h-4 w-4 shrink-0 text-primary-ink" />
          Pídele a quien administra el sistema que agregue en Vercel:
        </p>
        <p className="mt-2">
          <code className="rounded-lg bg-surface/90 px-2 py-1 font-mono text-xs font-semibold text-primary-ink">GEMINI_API_KEY</code>
        </p>
        <p className="mt-3 text-xs text-ink-3">
          La clave se crea gratis en Google AI Studio. Después de guardarla y volver a desplegar, entra de nuevo a esta página.
        </p>
      </div>
    </div>
  );
}

/** Quota, rate limit or any other failure, with a retry when it makes sense. */
function Problem({ problem, onRetry, busy }) {
  const waiting = problem.code === 'AI_QUOTA' || problem.code === 'RATE_LIMITED';
  const Icon = waiting ? Hourglass : AlertCircle;
  return (
    <div role="alert" className={`flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-start ${waiting ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger'}`}>
      <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{waiting ? 'Toca esperar un poco' : 'No se pudo generar el análisis'}</p>
        <p className="mt-0.5 text-sm">{problem.message}</p>
      </div>
      {!waiting ? (
        <Button variant="secondary" size="sm" icon={RotateCw} loading={busy} onClick={onRetry} className="shrink-0">
          Reintentar
        </Button>
      ) : null}
    </div>
  );
}

function ItemList({ items, icon: Icon, withPriority = false }) {
  return (
    <ol className="space-y-3">
      {items.map((item, index) => (
        <li key={`${index}-${item.title}`} className="flex gap-3 rounded-2xl bg-surface/70 p-3.5 ring-1 ring-line/70">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-secondary-soft text-primary-ink">
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold leading-snug text-ink">{item.title}</p>
            <p className="mt-0.5 text-sm text-ink-2">{item.detail}</p>
            {withPriority && item.priority ? (
              <Badge tone={PRIORITY_TONES[item.priority]} className="mt-2">
                {PRIORITY_LABELS[item.priority]}
              </Badge>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function InsightView({ insight, headingRef, timeZone }) {
  return (
    <div className="space-y-5">
      <div className="glass-deep p-4 sm:p-5">
        <h3 ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-on-deep-accent outline-none">
          <Sparkles aria-hidden="true" className="h-4 w-4" />
          En resumen
        </h3>
        <p className="mt-2 text-base leading-relaxed text-white">{insight.summary}</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="ia-hallazgos">
          <h3 id="ia-hallazgos" className="mb-3 font-display text-lg font-semibold">
            Hallazgos
          </h3>
          <ItemList items={insight.findings} icon={Lightbulb} />
        </section>
        <section aria-labelledby="ia-recomendaciones">
          <h3 id="ia-recomendaciones" className="mb-3 font-display text-lg font-semibold">
            Recomendaciones
          </h3>
          <ItemList items={insight.recommendations} icon={Target} withPriority />
        </section>
      </div>

      <section aria-labelledby="ia-alertas">
        <h3 id="ia-alertas" className="mb-3 font-display text-lg font-semibold">
          Alertas
        </h3>
        {insight.alerts?.length ? (
          <ul className="space-y-2">
            {insight.alerts.map((alert, index) => (
              <li key={`${index}-${alert.title}`} className="flex gap-3 rounded-2xl bg-warning-soft p-3.5 text-warning">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold">{alert.title}</p>
                  <p className="mt-0.5 text-sm">{alert.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">Nada preocupante en este periodo.</p>
        )}
      </section>

      <p className="text-xs text-ink-3">
        Generado el {generatedText(insight.generatedAt, timeZone)}
        {insight.cached ? ' · guardado: se reutiliza unas horas para no gastar la cuota gratuita' : ''}. Es una sugerencia automática: revísala
        con tu criterio.
      </p>
    </div>
  );
}

/**
 * «Análisis con IA» of the selected period. Opening the page only reads the saved analysis
 * (no quota spent); Gemini is asked only when the admin presses the button.
 */
export function AiInsightsPanel({ range, hasData }) {
  const { handleError, settings } = useAdmin();
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;
  const headingRef = useRef(null);
  const runId = useRef(0);

  const [loadingSaved, setLoadingSaved] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [insight, setInsight] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');

  useEffect(() => {
    const id = ++runId.current;
    const controller = new AbortController();
    setLoadingSaved(true);
    setInsight(null);
    setProblem(null);
    setBusy(false);
    apiGet('/api/admin/analytics/insights', { range }, { signal: controller.signal })
      .then((data) => {
        if (id !== runId.current) return;
        setConfigured(Boolean(data?.configured));
        setInsight(data?.insight || null);
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || id !== runId.current) return;
        if (error instanceof ApiError && error.status === 401) handleErrorRef.current(error);
      })
      .finally(() => {
        if (id === runId.current) setLoadingSaved(false);
      });
    return () => controller.abort();
  }, [range]);

  const generate = async (refresh) => {
    const id = runId.current;
    setBusy(true);
    setProblem(null);
    setAnnounce('Analizando tus números…');
    try {
      const data = await apiPost('/api/admin/analytics/insights', { range, refresh });
      if (id !== runId.current) return;
      setInsight(data.insight);
      setAnnounce('Análisis listo.');
      requestAnimationFrame(() => headingRef.current?.focus());
    } catch (error) {
      if (id !== runId.current) return;
      setAnnounce('');
      if (error instanceof ApiError && error.status === 401) {
        handleErrorRef.current(error);
        return;
      }
      if (error instanceof ApiError && error.code === 'AI_NOT_CONFIGURED') {
        setConfigured(false);
        return;
      }
      setProblem({ code: error instanceof ApiError ? error.code : null, message: errorMessage(error) });
    } finally {
      if (id === runId.current) setBusy(false);
    }
  };

  const option = rangeOption(range);
  const canGenerate = configured && hasData && !loadingSaved;

  return (
    <ConfigCard
      id="analisis-ia"
      icon={Sparkles}
      title="Análisis con IA"
      description={`Un resumen con hallazgos y recomendaciones para tu negocio, a partir de los números de los últimos ${option.label}.`}
      aside={
        // Without appointments the server refuses to ask the AI (AI_NO_DATA): no button then.
        insight && configured && hasData ? (
          <Button variant="secondary" size="sm" icon={RotateCw} loading={busy} onClick={() => generate(true)}>
            Regenerar
          </Button>
        ) : null
      }
      delay={120}
    >
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>

      {loadingSaved ? (
        <div className="space-y-3" aria-hidden="true">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : !configured ? (
        <NotConfigured />
      ) : (
        <div className="space-y-4" aria-busy={busy || undefined}>
          {problem ? <Problem problem={problem} busy={busy} onRetry={() => generate(Boolean(insight))} /> : null}

          {insight ? (
            <div className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              <InsightView insight={insight} headingRef={headingRef} timeZone={settings?.timezone} />
            </div>
          ) : busy ? (
            <div className="space-y-3" role="presentation">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-2">
                <Sparkles aria-hidden="true" className="h-4 w-4 animate-pulse text-accent-ink" />
                Analizando tus números… puede tardar unos segundos.
              </p>
              <Skeleton className="h-24 w-full" />
              <div className="grid gap-3 lg:grid-cols-2">
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3 rounded-2xl bg-secondary-soft/60 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-2">
                {hasData
                  ? 'La IA lee tus cifras del periodo y te dice qué está funcionando, qué mejorar y en qué fijarte.'
                  : 'Cuando haya citas en este periodo podrás pedir un análisis.'}
              </p>
              <Button icon={Sparkles} loading={busy} disabled={!canGenerate} onClick={() => generate(false)} className="shrink-0">
                Generar análisis
              </Button>
            </div>
          )}
        </div>
      )}

      <p className="mt-4 flex items-start gap-1.5 text-xs text-ink-3">
        <ShieldCheck aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
        A Google solo se envían cifras agregadas (totales y porcentajes), nunca nombres, teléfonos ni códigos de tus clientas.
      </p>
    </ConfigCard>
  );
}
