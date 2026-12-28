// The «Comprobante de cita» as a PNG on the server, for WhatsApp. Same drawing as «Descargar
// ticket» (shared/ticket-draw.js) on @napi-rs/canvas, with the fonts of the site bundled in
// server/assets/fonts and the colors of Configuración. On Cloudflare that module is
// cloudflare/ticket-canvas.js (alias in wrangler.jsonc). Any failure returns null and the caller
// falls back to the plain QR, so a missing native module or font never blocks a confirmation.

import path from 'node:path';
import { buildThemeTokens } from '../../shared/color.js';
import { DEFAULT_SETTINGS } from '../../shared/constants.js';
import { TICKET_HEIGHT, TICKET_WIDTH, drawTicket } from '../../shared/ticket-draw.js';

// process.cwd() is the project root locally, in tests and on Vercel (next.config.mjs traces
// these files into the API function with outputFileTracingIncludes).
const FONTS_DIR = path.join(process.cwd(), 'server', 'assets', 'fonts');
const PUBLIC_DIR = path.join(process.cwd(), 'public');
const FONT_FILES = [
  ['Inter_400Regular.ttf', 'Inter'],
  ['Inter_500Medium.ttf', 'Inter'],
  ['Inter_600SemiBold.ttf', 'Inter'],
  ['Inter_700Bold.ttf', 'Inter'],
  ['PlayfairDisplay_600SemiBold.ttf', 'Playfair Display'],
];
const DATA_URL = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;

let canvasModule = null;

/** Loads @napi-rs/canvas and registers the fonts once per process. */
async function loadCanvas() {
  if (canvasModule) return canvasModule;
  const mod = await import('@napi-rs/canvas');
  const { GlobalFonts } = mod;
  for (const [file, family] of FONT_FILES) {
    if (!GlobalFonts.registerFromPath(path.join(FONTS_DIR, file), family)) {
      throw new Error(`font not registered: ${file}`);
    }
  }
  canvasModule = mod;
  return mod;
}

/** The logo from Configuración: the bytes of a data URL (uploaded logo) or the path of a file in public/ (the default). */
function logoSource(logoUrl) {
  const value = String(logoUrl || DEFAULT_SETTINGS.logoUrl || '');
  const data = DATA_URL.exec(value);
  if (data) return Buffer.from(data[2], 'base64');
  if (!value.startsWith('/')) return null; // remote logos are never fetched from here
  const file = path.normalize(path.join(PUBLIC_DIR, value));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return null;
  return file;
}

/** Same values the browser reads from the CSS variables (src/lib/ticket-image.js readTheme). */
function themeFrom(settings) {
  const t = buildThemeTokens(settings?.themeColors || DEFAULT_SETTINGS.themeColors);
  return {
    bg: t['--color-bg'],
    secondary: t['--color-secondary'],
    primary: t['--color-primary'],
    accent: t['--color-accent'],
    text: t['--color-text'],
    text2: t['--color-text-2'],
    onPrimary: t['--color-on-primary'],
    onSecondary: t['--color-on-secondary'],
    display: '"Playfair Display"',
    sans: 'Inter',
    // The phone shows the code in a sans font too; Inter keeps the image the same on every server.
    mono: 'Inter',
  };
}

/**
 * The ticket PNG (1080 × 1620) as a Buffer, or null if it could not be drawn.
 * @param {{ appointment: object, settings: object, qrText: string, qrDataUrl?: string }} p
 *   qrDataUrl (the stored QR) is drawn only if qrText is empty or cannot be encoded.
 */
export async function renderTicketPng({ appointment, settings: rawSettings, qrText, qrDataUrl }) {
  try {
    const settings = typeof rawSettings?.toObject === 'function' ? rawSettings.toObject() : rawSettings;
    const { createCanvas, loadImage } = await loadCanvas();
    let logo = null;
    try {
      const source = logoSource(settings?.logoUrl);
      if (source) logo = await loadImage(source);
    } catch {
      logo = null; // a broken logo leaves the circle out, like in the browser
    }
    let qrImage = null;
    const storedQr = DATA_URL.exec(String(qrDataUrl || ''));
    if (!qrText && storedQr) qrImage = await loadImage(Buffer.from(storedQr[2], 'base64'));
    const canvas = createCanvas(TICKET_WIDTH, TICKET_HEIGHT);
    drawTicket(canvas.getContext('2d'), {
      theme: themeFrom(settings),
      appointment,
      businessName: settings?.businessName || DEFAULT_SETTINGS.businessName,
      instagramUrl: settings?.instagramUrl,
      qrText,
      logo,
      qrImage,
    });
    return await canvas.encode('png');
  } catch (error) {
    console.error('[ticket] could not draw the ticket image', error?.message || error);
    return null;
  }
}
