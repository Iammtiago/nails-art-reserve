// Ticket PNG drawn on a <canvas> (no html2canvas): colors and fonts are read from the
// live CSS variables, so the image follows the palette set in Configuración. The drawing itself
// is shared/ticket-draw.js, the same one the server uses for the image sent by WhatsApp.

import { drawGoldTicket } from '@shared/gold-ticket-draw.js';
import { goldTicketUrl } from '@shared/loyalty.js';
import { TICKET_HEIGHT, TICKET_WIDTH, drawTicket } from '@shared/ticket-draw.js';

const IMAGE_TIMEOUT_MS = 8000;

function cssVar(styles, name, fallback) {
  const value = styles.getPropertyValue(name).trim();
  return value || fallback;
}

function readTheme() {
  const styles = getComputedStyle(document.documentElement);
  const display = cssVar(styles, '--font-display', '');
  const sans = cssVar(styles, '--font-sans', '');
  return {
    bg: cssVar(styles, '--color-bg', '#F8F2FE'),
    secondary: cssVar(styles, '--color-secondary', '#D3B0F4'),
    primary: cssVar(styles, '--color-primary', '#4B1C71'),
    accent: cssVar(styles, '--color-accent', '#8E3FC7'),
    text: cssVar(styles, '--color-text', '#2A0F40'),
    text2: cssVar(styles, '--color-text-2', '#5B4670'),
    onPrimary: cssVar(styles, '--color-on-primary', '#FFFFFF'),
    onSecondary: cssVar(styles, '--color-on-secondary', cssVar(styles, '--color-text', '#2A0F40')),
    display: display ? `${display}, Georgia, serif` : 'Georgia, serif',
    sans: sans ? `${sans}, system-ui, sans-serif` : 'system-ui, sans-serif',
  };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('missing image'));
      return;
    }
    const img = new Image();
    // Remote logos must allow CORS, or the canvas would be tainted (they are skipped instead).
    if (/^https?:\/\//i.test(src)) img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => reject(new Error('image timeout')), IMAGE_TIMEOUT_MS);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('image failed'));
    };
    img.src = src;
  });
}

async function waitForFonts(theme) {
  if (typeof document === 'undefined' || !document.fonts) return;
  const specs = [`600 64px ${theme.display}`, `400 30px ${theme.sans}`, `600 36px ${theme.sans}`];
  await Promise.allSettled(specs.map((spec) => document.fonts.load(spec)));
  await document.fonts.ready;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No se pudo crear la imagen.'))), 'image/png');
  });
}

function newCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = TICKET_WIDTH;
  canvas.height = TICKET_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas no disponible.');
  return { canvas, ctx };
}

/** Same URL the server puts in the QR (server/lib/qr.js): opens the scanner with the code. */
function verificationUrlFor(code) {
  return `${window.location.origin}/admin/escanear?codigo=${encodeURIComponent(String(code || '').toUpperCase())}`;
}

/**
 * Draws the ticket and returns a PNG Blob (1080 × 1620).
 * @param {{ appointment: object, businessName: string, logoUrl?: string, instagramUrl?: string }} p
 */
export async function createTicketBlob({ appointment, businessName, logoUrl, instagramUrl }) {
  const theme = readTheme();
  const [, logo, qr] = await Promise.allSettled([waitForFonts(theme), loadImage(logoUrl || '/logo.png'), loadImage(appointment.qrDataUrl)]);

  const { canvas, ctx } = newCanvas();
  drawTicket(ctx, {
    theme,
    appointment,
    businessName,
    instagramUrl,
    qrText: appointment.qrText || verificationUrlFor(appointment.bookingCode),
    logo: logo.status === 'fulfilled' ? logo.value : null,
    qrImage: qr.status === 'fulfilled' ? qr.value : null,
  });
  return canvasToBlob(canvas);
}

/** The golden ticket of a loyalty prize (shared/gold-ticket-draw.js) as a PNG Blob (1080 × 1620). */
export async function createGoldTicketBlob({ ticket, businessName, logoUrl }) {
  const theme = readTheme();
  const [, logo] = await Promise.allSettled([waitForFonts(theme), loadImage(logoUrl || '/logo.png')]);
  const { canvas, ctx } = newCanvas();
  drawGoldTicket(ctx, {
    theme,
    ticket,
    businessName,
    qrText: goldTicketUrl(window.location.origin, ticket.code),
    logo: logo.status === 'fulfilled' ? logo.value : null,
  });
  return canvasToBlob(canvas);
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers start the download asynchronously: revoke a bit later.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Touch devices get the share sheet ("Guardar imagen" → Fotos); desktops download. */
function prefersShareSheet() {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * Saves the ticket image. Call it straight from the click handler (iOS needs the user gesture).
 * `text` travels with the image in the share sheet.
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 */
export async function saveTicketImage(blob, code, { prefix = 'nails-art-cita', title = 'Mi cita', text } = {}) {
  const fileName = `${prefix}-${String(code || 'ticket').toUpperCase()}.png`;
  let file = null;
  try {
    file = new File([blob], fileName, { type: 'image/png' });
  } catch {
    file = null;
  }

  if (file && prefersShareSheet() && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, ...(text ? { text } : {}) });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
      // Share refused (e.g. lost user activation): fall back to a plain download.
    }
  }

  downloadBlob(blob, fileName);
  return 'downloaded';
}
