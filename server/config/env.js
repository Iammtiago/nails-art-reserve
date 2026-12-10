// Environment access, read on every call so tests and serverless cold starts see current values.

export function env() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    mongoUri: (process.env.MONGODB_URI || '').trim(),
    sessionSecret: process.env.ADMIN_SESSION_SECRET || '',
    // Public links (tickets, QR) never come from the request's Host header when a trusted URL is known.
    appUrl: (
      process.env.APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')
    )
      .trim()
      .replace(/\/+$/, ''),
    corsOrigins: (process.env.CORS_ORIGINS || '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    apiPort: Number(process.env.API_PORT) || 4000,
    // Scheduled jobs (GitHub Actions every 10 minutes) send «Authorization: Bearer <CRON_SECRET>».
    cronSecret: (process.env.CRON_SECRET || '').trim(),
    // Evolution API (WhatsApp). Without URL and key no message is sent and nothing breaks.
    evolution: {
      url: (process.env.EVOLUTION_API_URL || '').trim().replace(/\/+$/, ''),
      apiKey: (process.env.EVOLUTION_API_KEY || '').trim(),
      instance: (process.env.EVOLUTION_INSTANCE || '').trim() || 'nails-art',
    },
    // Google Gemini (Análisis con IA). Without the key the stats still work; only the AI panel says it is off.
    gemini: {
      apiKey: (process.env.GEMINI_API_KEY || '').trim(),
      // Optional override; the default is a free-tier Flash model (see insights.service.js).
      model: (process.env.GEMINI_MODEL || '').trim(),
    },
    rateLimitsEnabled: nodeEnv !== 'test' || process.env.ENFORCE_RATE_LIMIT === '1',
  };
}

export const SESSION_SECRET_MIN_LENGTH = 32;
