// The golden ticket of a loyalty prize, drawn on any Canvas 2D context with the same tools as the
// appointment ticket. The gold is fixed on purpose: it must look like a prize with any palette.

import { formatDateNumeric } from './format.js';
import { formatGoldCode } from './loyalty.js';
import { TICKET_HEIGHT as HEIGHT, TICKET_WIDTH as WIDTH, drawLogo, drawQrModules, drawSpacedCentered, fitText, roundedRect, setFont, ticketPath, withAlpha } from './ticket-draw.js';

const INK = '#3B2206';
const INK_SOFT = '#5E3B0C';
const NIGHT = '#1E0B2E';
const GOLD = [
  [0, '#FFF1BF'],
  [0.22, '#F3CF6A'],
  [0.45, '#FFE9A6'],
  [0.7, '#E0AE43'],
  [1, '#F8DC8A'],
];
const CARD = { x: 80, y: 70, w: 920, h: 1480, r: 56 };
const NOTCH_Y = 1030;
// Sparkles around the card and on its corners: x, y, radius, opacity.
const NIGHT_SPARKS = [[42, 180, 16, 0.9], [1040, 120, 20, 1], [40, 700, 12, 0.7], [1042, 640, 14, 0.8], [1036, 1290, 18, 0.9], [44, 1400, 20, 1], [540, 36, 14, 0.8], [250, 1588, 12, 0.7], [820, 1586, 16, 0.9]];
const CARD_SPARKS = [[190, 200, 26, 0.95], [890, 200, 26, 0.95], [240, 290, 13, 0.8], [840, 290, 13, 0.8]];

/** Four-pointed star. */
function spark(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  for (const word of text.split(/\s+/)) {
    const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(joined).width <= maxWidth) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

/** The prize as large as it fits in three lines, centered on `cy`. */
function drawPrize(ctx, text, cx, cy, maxWidth, family) {
  let size = 108;
  let lines;
  do {
    size -= 4;
    setFont(ctx, 600, size, family);
    lines = wrap(ctx, text, maxWidth);
  } while (size > 40 && (lines.length > 3 || lines.some((l) => ctx.measureText(l).width > maxWidth)));
  const step = size * 1.16;
  const top = cy - ((lines.length - 1) * step) / 2 + size * 0.34;
  lines.slice(0, 3).forEach((line, i) => ctx.fillText(fitText(ctx, line, { maxWidth, size, minSize: size, weight: 600, family }), cx, top + i * step));
}

/** Red band across the ticket, between the prize and the name: a demo one must never pass for real. */
function drawDemoBand(ctx, family) {
  ctx.save();
  ctx.translate(WIDTH / 2, 800);
  ctx.rotate(-0.05);
  ctx.fillStyle = withAlpha('#B4123B', 0.92);
  ctx.fillRect(-WIDTH, -46, WIDTH * 2, 92);
  ctx.fillStyle = '#FFFFFF';
  setFont(ctx, 700, 50, family);
  drawSpacedCentered(ctx, 'DEMO · SIN VALIDEZ', 0, 18, 8);
  ctx.restore();
}

/**
 * Paints the whole ticket (TICKET_WIDTH × TICKET_HEIGHT).
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ theme: object, ticket: { name, reward, code, startsOn, expiresOn, demo? }, businessName: string,
 *   qrText: string, logo?: CanvasImageSource|null }} p  theme: primary, display and sans; the logo already loaded.
 */
export function drawGoldTicket(ctx, { theme, ticket, businessName, qrText, logo = null }) {
  const cx = WIDTH / 2;
  const { x, y, w, h, r } = CARD;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';

  const night = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  night.addColorStop(0, NIGHT);
  night.addColorStop(1, theme.primary);
  ctx.fillStyle = night;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (const [sx, sy, sr, alpha] of NIGHT_SPARKS) spark(ctx, sx, sy, sr, withAlpha('#FFE08A', alpha));

  // Gold sheet with a glow, then a diagonal shine and a fine double frame.
  const gold = ctx.createLinearGradient(x, y, x + w, y + h);
  for (const [stop, color] of GOLD) gold.addColorStop(stop, color);
  ctx.save();
  ctx.shadowColor = withAlpha('#FFD25E', 0.55);
  ctx.shadowBlur = 70;
  ticketPath(ctx, x, y, w, h, r, NOTCH_Y, 34);
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.restore();
  ctx.save();
  ticketPath(ctx, x, y, w, h, r, NOTCH_Y, 34);
  ctx.clip();
  ctx.fillStyle = withAlpha('#FFFFFF', 0.2);
  for (const [from, width] of [[430, 130], [610, 40]]) {
    ctx.beginPath();
    ctx.moveTo(x + from, y);
    ctx.lineTo(x + from + width, y);
    ctx.lineTo(x + from + width - 640, y + h);
    ctx.lineTo(x + from - 640, y + h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = withAlpha(INK_SOFT, 0.55);
  ctx.lineWidth = 3;
  ticketPath(ctx, x + 22, y + 22, w - 44, h - 44, r - 16, NOTCH_Y, 34);
  ctx.stroke();
  for (const [sx, sy, sr, alpha] of CARD_SPARKS) spark(ctx, sx, sy, sr, withAlpha('#FFFFFF', alpha));

  if (logo) drawLogo(ctx, logo, cx, 210, 78, { secondary: '#FFFFFF' });
  const inner = w - 160;
  ctx.fillStyle = INK_SOFT;
  ctx.fillText(fitText(ctx, businessName || 'Nails Art', { maxWidth: inner, size: 46, minSize: 32, weight: 600, family: theme.display }), cx, 362);
  ctx.fillStyle = INK;
  setFont(ctx, 700, 50, theme.sans);
  drawSpacedCentered(ctx, 'TICKET DORADO', cx, 440, 12);

  ctx.fillStyle = INK;
  drawPrize(ctx, ticket.reward, cx, 660, inner, theme.display);

  ctx.fillStyle = INK_SOFT;
  setFont(ctx, 500, 32, theme.sans);
  ctx.fillText('Para', cx, 888);
  ctx.fillStyle = INK;
  ctx.fillText(fitText(ctx, ticket.name, { maxWidth: inner, size: 52, minSize: 32, weight: 600, family: theme.sans }), cx, 950);

  ctx.save();
  ctx.strokeStyle = withAlpha(INK_SOFT, 0.6);
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 14]);
  ctx.beginPath();
  ctx.moveTo(x + 62, NOTCH_Y);
  ctx.lineTo(x + w - 62, NOTCH_Y);
  ctx.stroke();
  ctx.restore();

  // Stub: QR on white and, next to it, the dates and the code.
  const qr = { x: x + 70, y: 1090, size: 330 };
  roundedRect(ctx, qr.x, qr.y, qr.size, qr.size, 28);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  drawQrModules(ctx, qrText, qr.x + 8, qr.y + 8, qr.size - 16, INK);

  const left = qr.x + qr.size + 50;
  const right = x + w - 70;
  ctx.textAlign = 'left';
  const rows = [
    ['Válido desde', formatDateNumeric(ticket.startsOn), 1120],
    ['Úsalo hasta', formatDateNumeric(ticket.expiresOn), 1236],
    ['Código', formatGoldCode(ticket.code), 1352],
  ];
  for (const [label, value, rowY] of rows) {
    ctx.fillStyle = INK_SOFT;
    setFont(ctx, 500, 28, theme.sans);
    ctx.fillText(label, left, rowY);
    ctx.fillStyle = INK;
    ctx.fillText(fitText(ctx, value, { maxWidth: right - left, size: 54, minSize: 34, weight: 700, family: theme.sans }), left, rowY + 56);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  ctx.fillText(fitText(ctx, 'Muéstralo al llegar. Vale una sola vez.', { maxWidth: inner, size: 32, minSize: 24, weight: 600, family: theme.sans }), cx, 1484);
  if (ticket.demo) drawDemoBand(ctx, theme.sans);
}
