// Replaces src/lib/server-settings.js in the Cloudflare build (next.config.mjs). A page render
// cannot hold a MongoDB connection on Workers, so it asks the API object, which keeps one open.

import 'server-only';
import { cache } from 'react';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { DEFAULT_SETTINGS } from '../shared/constants.js';
import { apiObject } from './api-stub.js';

export const getPublicSettings = cache(async () => {
  try {
    const response = await apiObject(getCloudflareContext().env).fetch('https://api.internal/api/settings');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { settings: (await response.json()).settings, error: null };
  } catch (error) {
    console.error('[render] settings unavailable', error?.message || error);
    return { settings: null, error: 'unavailable' };
  }
});

/** Theme colors for the <style> tag; falls back to the logo palette. */
export async function getThemeColors() {
  const { settings } = await getPublicSettings();
  return settings?.themeColors || DEFAULT_SETTINGS.themeColors;
}
