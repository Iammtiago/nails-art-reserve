// The ticket as Cloudflare draws it (cloudflare/ticket-canvas.js), run here without Workers: same
// functions and files, with the WebAssembly read from node_modules instead of bundled by wrangler.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import * as native from '@napi-rs/canvas';
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { createCanvasModule } from '../../cloudflare/svg-canvas-module.js';
import { drawTicket } from '../../shared/ticket-draw.js';

const FONTS = new URL('../assets/fonts/', import.meta.url);
const LOGO = new URL('../../public/logo.png', import.meta.url);
const NAMES = readdirSync(FONTS).filter((name) => name.endsWith('.ttf'));
const theme = {
  bg: '#F9F2FE', secondary: '#D3B0F4', primary: '#4B1C72', accent: '#8E3FC7', text: '#2A0F40', text2: '#5B4670',
  onSecondary: '#2A0F40', display: '"Playfair Display"', sans: 'Inter', mono: 'Inter',
};
const appointment = {
  bookingCode: 'XYHNRS',
  clientName: 'María José Ñáñez & <Cía>',
  serviceName: 'Manicura + pedicura con esmaltado semipermanente',
  date: '2026-12-07',
  timeSlot: '09:00',
  endTime: '10:30',
};

let svg;
before(async () => {
  await initWasm(readFileSync(new URL('../../node_modules/@resvg/resvg-wasm/index_bg.wasm', import.meta.url)));
  svg = createCanvasModule({
    files: Object.fromEntries([['logo.png', readFileSync(LOGO)], ...NAMES.map((name) => [name, readFileSync(new URL(name, FONTS))])]),
    toPng: async (source) => new Resvg(source).render().asPng(),
  });
  for (const name of NAMES) {
    const family = name.startsWith('Inter') ? 'Inter' : 'Playfair Display';
    assert.ok(svg.GlobalFonts.registerFromPath(`server/assets/fonts/${name}`, family), name);
    native.GlobalFonts.registerFromPath(new URL(name, FONTS).pathname, family);
  }
});

async function ticket(canvasModule, logo) {
  const canvas = canvasModule.createCanvas(1080, 1620);
  drawTicket(canvas.getContext('2d'), {
    theme, appointment, businessName: 'Nails Art', instagramUrl: 'https://www.instagram.com/nailsart.sc',
    qrText: 'https://nails-art.test/admin/escanear?codigo=XYHNRS', logo,
  });
  return canvas.encode('png');
}

async function pixels(png) {
  const image = await native.loadImage(png);
  const context = native.createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

describe('WhatsApp ticket on Cloudflare', () => {
  it('looks the same as the one of @napi-rs/canvas', async () => {
    const [a, b] = await Promise.all([
      pixels(await ticket(native, await native.loadImage(readFileSync(LOGO)))),
      pixels(await ticket(svg, await svg.loadImage('/any/folder/public/logo.png'))),
    ]);
    assert.deepEqual([b.width, b.height], [1080, 1620]);
    assert.deepEqual([a.width, a.height], [1080, 1620]);
    let different = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > 64) different += 1;
    }
    // Only the edges of the letters may change a little.
    assert.ok(different / (1080 * 1620) < 0.01, `${different} different pixels`);
  });

  it('reads PNG and JPEG logos and refuses the rest, so the ticket goes without a logo', async () => {
    const source = native.createCanvas(300, 200);
    source.getContext('2d').fillRect(0, 0, 300, 200);
    for (const type of ['png', 'jpeg']) {
      const { width, height } = await svg.loadImage(await source.encode(type));
      assert.deepEqual([width, height], [300, 200], type);
    }
    await assert.rejects(svg.loadImage(Buffer.from('AAAA', 'base64')));
    await assert.rejects(svg.loadImage('/public/other.png'));
    assert.equal(svg.GlobalFonts.registerFromPath('missing_400.ttf', 'Inter'), false);
  });
});
