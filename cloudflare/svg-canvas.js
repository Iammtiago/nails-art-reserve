// The part of Canvas 2D that shared/ticket-draw.js uses, written as SVG. Workers cannot load
// @napi-rs/canvas (a native module), so ticket-canvas.js draws the same ticket here and turns the
// SVG into a PNG with WebAssembly. Text becomes outlines: the PNG step needs no fonts.
// The card's soft shadow is left out: @napi-rs/canvas does not show it either, and blurring it takes
// most of a second of CPU, during which the API answers nobody else.
// Pure, so the tests run it in Node.js.

const FONT = /^(\d+) ([\d.]+)px (.+)$/;
const COLOR = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i;

const n = (value) => String(Math.round(value * 100) / 100);
const attr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The same color as an SVG color plus its opacity (SVG 1.1 has no rgba()). */
function paint(kind, color) {
  const rgba = COLOR.exec(String(color).trim());
  if (!rgba) return `${kind}="${attr(color)}"`;
  const opacity = rgba[4] === undefined ? '' : ` ${kind}-opacity="${attr(rgba[4])}"`;
  return `${kind}="rgb(${rgba[1]},${rgba[2]},${rgba[3]})"${opacity}`;
}

const initialState = () => ({
  fillStyle: '#000000',
  strokeStyle: '#000000',
  lineWidth: 1,
  font: '400 10px sans-serif',
  textAlign: 'left',
  textBaseline: 'alphabetic',
  imageSmoothingEnabled: true,
  dash: [],
  clipAttr: '',
});

export class SvgContext {
  /** @param {(weight: string, family: string) => object} fontFor opentype.js font for a weight and family */
  constructor(width, height, fontFor) {
    this.width = width;
    this.height = height;
    this.fontFor = fontFor;
    this.defs = [];
    this.body = [];
    this.stack = [];
    this.path = [];
    this.last = null;
    Object.assign(this, initialState());
  }

  save() {
    this.stack.push(Object.fromEntries(Object.keys(initialState()).map((key) => [key, this[key]])));
  }

  restore() {
    Object.assign(this, this.stack.pop());
  }

  setLineDash(dash) {
    this.dash = [...dash];
  }

  // ---------- paths ----------

  beginPath() {
    this.path = [];
    this.last = null;
  }

  moveTo(x, y) {
    this.path.push(`M${n(x)} ${n(y)}`);
    this.last = [x, y];
  }

  lineTo(x, y) {
    this.path.push(`${this.last ? 'L' : 'M'}${n(x)} ${n(y)}`);
    this.last = [x, y];
  }

  closePath() {
    this.path.push('Z');
  }

  arcTo(x1, y1, x2, y2, radius) {
    const [x0, y0] = this.last;
    const a = [x0 - x1, y0 - y1];
    const b = [x2 - x1, y2 - y1];
    const la = Math.hypot(...a);
    const lb = Math.hypot(...b);
    const cross = a[0] * b[1] - a[1] * b[0];
    if (!la || !lb || Math.abs(cross) < 1e-6) {
      this.lineTo(x1, y1);
      return;
    }
    const half = Math.acos((a[0] * b[0] + a[1] * b[1]) / (la * lb)) / 2;
    const reach = radius / Math.tan(half);
    this.lineTo(x1 + (a[0] / la) * reach, y1 + (a[1] / la) * reach);
    const end = [x1 + (b[0] / lb) * reach, y1 + (b[1] / lb) * reach];
    this.path.push(`A${n(radius)} ${n(radius)} 0 0 ${cross < 0 ? 1 : 0} ${n(end[0])} ${n(end[1])}`);
    this.last = end;
  }

  arc(cx, cy, radius, from, to, counterclockwise = false) {
    const point = (angle) => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
    this.lineTo(...point(from));
    const turn = counterclockwise ? -1 : 1;
    let sweep = (to - from) * turn;
    if (sweep < 0) sweep = (sweep % (Math.PI * 2)) + Math.PI * 2;
    sweep = Math.min(sweep, Math.PI * 2);
    // Two halves: one SVG arc cannot draw a whole circle.
    for (const part of [0.5, 1]) {
      const end = point(from + turn * sweep * part);
      this.path.push(`A${n(radius)} ${n(radius)} 0 0 ${counterclockwise ? 0 : 1} ${n(end[0])} ${n(end[1])}`);
      this.last = end;
    }
  }

  // ---------- painting ----------

  createLinearGradient(x1, y1, x2, y2) {
    const id = `g${this.defs.length}`;
    const index = this.defs.push('') - 1;
    const stops = [];
    return {
      id,
      addColorStop: (offset, color) => {
        stops.push(`<stop offset="${n(offset)}" ${paint('stop', color).replace(/^stop=/, 'stop-color=')}/>`);
        this.defs[index] =
          `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}">${stops.join('')}</linearGradient>`;
      },
    };
  }

  add(shape) {
    this.body.push(`<g${this.clipAttr}>${shape}</g>`);
  }

  fillPaint() {
    return this.fillStyle?.id ? `fill="url(#${this.fillStyle.id})"` : paint('fill', this.fillStyle);
  }

  fillPathData(d) {
    this.add(`<path d="${d}" ${this.fillPaint()}/>`);
  }

  fill() {
    this.fillPathData(this.path.join(''));
  }

  stroke() {
    const dash = this.dash.length ? ` stroke-dasharray="${this.dash.map(n).join(' ')}"` : '';
    this.add(`<path d="${this.path.join('')}" fill="none" ${paint('stroke', this.strokeStyle)} stroke-width="${n(this.lineWidth)}"${dash}/>`);
  }

  clip() {
    const id = `c${this.defs.length}`;
    this.defs.push(`<clipPath id="${id}"${this.clipAttr}><path d="${this.path.join('')}"/></clipPath>`);
    this.clipAttr = ` clip-path="url(#${id})"`;
  }

  fillRect(x, y, w, h) {
    this.add(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" ${this.fillPaint()}/>`);
  }

  drawImage(image, x, y, w, h) {
    const rendering = this.imageSmoothingEnabled ? '' : ' image-rendering="optimizeSpeed"';
    this.add(`<image x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="none"${rendering} href="${attr(image.href)}"/>`);
  }

  // ---------- text ----------

  currentFont() {
    const [, weight, size, family] = FONT.exec(this.font);
    return { font: this.fontFor(weight, family), size: Number(size) };
  }

  measureText(text) {
    const { font, size } = this.currentFont();
    return { width: font.getAdvanceWidth(String(text), size) };
  }

  fillText(text, x, y) {
    const { font, size } = this.currentFont();
    const width = this.textAlign === 'left' ? 0 : font.getAdvanceWidth(String(text), size);
    const start = this.textAlign === 'center' ? x - width / 2 : x - width;
    const d = font.getPath(String(text), start, y, size).toPathData(2);
    if (d) this.fillPathData(d);
  }

  toSvg() {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">` +
      `<defs>${this.defs.join('')}</defs>${this.body.join('')}</svg>`
    );
  }
}
