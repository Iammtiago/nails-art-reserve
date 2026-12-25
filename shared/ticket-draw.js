// The «Comprobante de cita» ticket, drawn on any Canvas 2D context: the browser's <canvas>
// (src/lib/ticket-image.js, «Descargar ticket») and the server's @napi-rs/canvas
// (server/lib/ticket-image.js, the image sent by WhatsApp). One drawing, so both look the same.

import QRCode from 'qrcode';
import { formatDateLong, formatTimeRange } from './format.js';

export const TICKET_WIDTH = 1080;
export const TICKET_HEIGHT = 1620;
const WIDTH = TICKET_WIDTH;
const HEIGHT = TICKET_HEIGHT;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/** '#RRGGBB' | '#RGB' | 'rgb(r g b)' | 'rgb(r, g, b)' -> 'rgba(r, g, b, a)'. */
export function withAlpha(color, alpha) {
  const value = String(color).trim();
  let rgb = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    const n = parseInt(h, 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  } else {
    const fn = /^rgba?\(([^)]+)\)$/i.exec(value);
    if (fn) rgb = fn[1].split(/[\s,/]+/).slice(0, 3).map(Number);
  }
  if (!rgb || rgb.some((v) => Number.isNaN(v))) return `rgba(0, 0, 0, ${alpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function setFont(ctx, weight, size, family) {
  ctx.font = `${weight} ${size}px ${family}`;
}

/** Shrinks the font down to `minSize`; past that, ellipsizes. Leaves ctx.font set. */
export function fitText(ctx, text, { maxWidth, size, minSize, weight, family }) {
  let current = size;
  setFont(ctx, weight, current, family);
  while (ctx.measureText(text).width > maxWidth && current > minSize) {
    current -= 2;
    setFont(ctx, weight, current, family);
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Text with manual letter spacing (ctx.letterSpacing is not available everywhere). */
export function spacedWidth(ctx, text, spacing) {
  const chars = [...text];
  return chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) + spacing * Math.max(chars.length - 1, 0);
}

export function drawSpacedCentered(ctx, text, centerX, y, spacing) {
  const chars = [...text];
  let x = centerX - spacedWidth(ctx, text, spacing) / 2;
  const align = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const ch of chars) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + spacing;
  }
  ctx.textAlign = align;
}

export function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Rounded card with two semicircular notches cut into the sides at `notchY`. */
export function ticketPath(ctx, x, y, w, h, r, notchY, notchR) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, notchY - notchR);
  ctx.arc(x + w, notchY, notchR, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, notchY + notchR);
  ctx.arc(x, notchY, notchR, Math.PI / 2, -Math.PI / 2, true);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

export function drawLogo(ctx, img, cx, cy, radius, theme) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 10, 0, Math.PI * 2);
  ctx.fillStyle = withAlpha(theme.secondary, 0.55);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.max((radius * 2) / iw, (radius * 2) / ih);
  const w = iw * scale;
  const h = ih * scale;
  ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

/** Paints a QR (2-module quiet zone) into the square. Returns false if it could not be built. */
export function drawQrModules(ctx, text, x, y, size, ink) {
  if (!text) return false;
  try {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const count = modules.size;
    const total = count + 4;
    const cell = size / total;
    ctx.fillStyle = ink;
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (modules.get(row, col)) {
          // +0.5 px overlap avoids hairline gaps between cells on scaled canvases.
          ctx.fillRect(x + (col + 2) * cell, y + (row + 2) * cell, cell + 0.5, cell + 0.5);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Paints the whole ticket (TICKET_WIDTH × TICKET_HEIGHT) on `ctx`.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ theme: object, appointment: object, businessName: string, instagramUrl?: string,
 *   qrText: string, logo?: CanvasImageSource|null, qrImage?: CanvasImageSource|null }} p
 *   theme: bg, secondary, primary, accent, text, text2, onSecondary, display, sans and optional mono.
 *   logo and qrImage must already be loaded (qrImage is only a fallback if qrText cannot be drawn).
 */
export function drawTicket(ctx, { theme, appointment, businessName, instagramUrl, qrText, logo = null, qrImage = null }) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  const cx = WIDTH / 2;

  // Background: soft vertical gradient.
  const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  bg.addColorStop(0, theme.bg);
  bg.addColorStop(1, theme.secondary);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Card with notches and a soft shadow.
  const card = { x: 80, y: 70, w: 920, h: 1480, r: 56 };
  const notchY = 1090;
  ctx.save();
  ctx.shadowColor = withAlpha(theme.primary, 0.2);
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 24;
  ticketPath(ctx, card.x, card.y, card.w, card.h, card.r, notchY, 34);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  const inner = card.w - 160;

  // Logo.
  if (logo) drawLogo(ctx, logo, cx, 190, 80, theme);

  // Business name and subtitle.
  ctx.fillStyle = theme.text;
  const name = fitText(ctx, businessName || 'Nails Art', { maxWidth: inner, size: 64, minSize: 40, weight: 600, family: theme.display });
  ctx.fillText(name, cx, 352);

  ctx.fillStyle = theme.accent;
  setFont(ctx, 600, 26, theme.sans);
  drawSpacedCentered(ctx, 'COMPROBANTE DE CITA', cx, 400, 6);

  // QR code on a soft frame.
  const qrSize = 400;
  const qrX = cx - qrSize / 2;
  const qrY = 440;
  roundedRect(ctx, qrX - 20, qrY - 20, qrSize + 40, qrSize + 40, 32);
  ctx.fillStyle = withAlpha(theme.secondary, 0.22);
  ctx.fill();
  ctx.save();
  roundedRect(ctx, qrX, qrY, qrSize, qrSize, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  // Draw the QR from its modules: no image decoding, so it cannot silently go missing on phones
  // (a failed data-URL decode used to leave the frame empty). The image is only a fallback.
  const drawn = drawQrModules(ctx, qrText, qrX, qrY, qrSize, theme.text);
  if (!drawn && qrImage) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrImage, qrX, qrY, qrSize, qrSize);
  }
  ctx.restore();

  // Booking code on a secondary block.
  const codeBox = { x: 180, y: 892, w: 720, h: 156 };
  roundedRect(ctx, codeBox.x, codeBox.y, codeBox.w, codeBox.h, 32);
  ctx.fillStyle = theme.secondary;
  ctx.fill();
  const code = String(appointment.bookingCode || '').toUpperCase();
  let codeSize = 104;
  setFont(ctx, 700, codeSize, theme.mono || MONO);
  while (spacedWidth(ctx, code, codeSize * 0.28) > codeBox.w - 80 && codeSize > 56) {
    codeSize -= 4;
    setFont(ctx, 700, codeSize, theme.mono || MONO);
  }
  ctx.fillStyle = theme.onSecondary;
  drawSpacedCentered(ctx, code, cx, codeBox.y + codeBox.h / 2 + codeSize * 0.36, codeSize * 0.28);

  // Perforation between the notches.
  ctx.save();
  ctx.strokeStyle = withAlpha(theme.secondary, 0.9);
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 14]);
  ctx.beginPath();
  ctx.moveTo(card.x + 56, notchY);
  ctx.lineTo(card.x + card.w - 56, notchY);
  ctx.stroke();
  ctx.restore();

  // Detail rows.
  const rows = [
    ['Nombre', appointment.clientName],
    ['Servicio', appointment.serviceName],
    ['Fecha', formatDateLong(appointment.date, { withYear: true })],
    ['Hora', formatTimeRange(appointment.timeSlot, appointment.endTime)],
  ];
  const left = card.x + 80;
  const right = card.x + card.w - 80;
  let rowY = 1166;
  rows.forEach(([label, value], index) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.text2;
    setFont(ctx, 400, 30, theme.sans);
    ctx.fillText(label, left, rowY);
    const labelWidth = ctx.measureText(label).width;

    ctx.textAlign = 'right';
    ctx.fillStyle = theme.text;
    const fitted = fitText(ctx, String(value || ''), { maxWidth: right - left - labelWidth - 40, size: 36, minSize: 26, weight: 600, family: theme.sans });
    ctx.fillText(fitted, right, rowY);

    if (index < rows.length - 1) {
      ctx.fillStyle = withAlpha(theme.secondary, 0.45);
      ctx.fillRect(left, rowY + 26, right - left, 2);
    }
    rowY += 74;
  });

  // Footer.
  ctx.textAlign = 'center';
  ctx.fillStyle = theme.text2;
  const note = fitText(ctx, 'Muestra este código al llegar', { maxWidth: inner, size: 32, minSize: 24, weight: 500, family: theme.sans });
  ctx.fillText(note, cx, 1462);

  const match = /instagram\.com\/([A-Za-z0-9._]+)/i.exec(String(instagramUrl || ''));
  if (match) {
    ctx.fillStyle = theme.primary;
    const handle = fitText(ctx, `@${match[1]}`, { maxWidth: inner, size: 30, minSize: 22, weight: 600, family: theme.sans });
    ctx.fillText(handle, cx, 1508);
  }

}
