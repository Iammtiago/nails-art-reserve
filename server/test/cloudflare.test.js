// The Cloudflare setup that can be checked without Workers: the schedules and the settings file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { BACKUP_CRON, JOBS, jobFor, missingForJobs } from '../../cloudflare/jobs.js';

const text = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));

describe('cloudflare', () => {
  it('every cron trigger has its job, and every job its trigger', () => {
    assert.deepEqual([...config.triggers.crons].sort(), [...Object.keys(JOBS), BACKUP_CRON].sort());
    assert.equal(jobFor('0 0 * * *'), null);
  });

  it('jobs stay off, naming what is missing, until WhatsApp is configured', () => {
    assert.deepEqual(missingForJobs({}), ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'CRON_SECRET']);
    assert.deepEqual(missingForJobs({ EVOLUTION_API_URL: 'https://x', EVOLUTION_API_KEY: 'k', CRON_SECRET: 'short' }), ['CRON_SECRET']);
    assert.deepEqual(missingForJobs({ EVOLUTION_API_URL: 'https://x', EVOLUTION_API_KEY: 'k', CRON_SECRET: 'a'.repeat(16) }), []);
  });

  it('publishes on one address, the one of the tickets, and writes no secret in the file', () => {
    assert.equal(config.vars.APP_URL, `https://${config.routes[0].pattern}`);
    assert.deepEqual(Object.keys(config.vars).sort(), ['APP_URL', 'NODE_ENV']);
    assert.equal(config.workers_dev, false);
  });
});
