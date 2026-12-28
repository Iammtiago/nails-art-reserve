// Stands in for @napi-rs/canvas on Workers (alias in wrangler.jsonc), so WhatsApp carries the whole
// «Comprobante de cita» there too. wrangler bundles the fonts, the default logo and the WebAssembly.

import { Resvg, initWasm } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';
import logo from '../public/logo.png';
import interRegular from '../server/assets/fonts/Inter_400Regular.ttf';
import interMedium from '../server/assets/fonts/Inter_500Medium.ttf';
import interSemiBold from '../server/assets/fonts/Inter_600SemiBold.ttf';
import interBold from '../server/assets/fonts/Inter_700Bold.ttf';
import playfair from '../server/assets/fonts/PlayfairDisplay_600SemiBold.ttf';
import { createCanvasModule } from './svg-canvas-module.js';

let ready = null;

async function toPng(svg) {
  ready ||= initWasm(resvgWasm);
  await ready;
  const image = new Resvg(svg);
  try {
    const rendered = image.render();
    try {
      return rendered.asPng();
    } finally {
      rendered.free();
    }
  } finally {
    image.free();
  }
}

export const { GlobalFonts, createCanvas, loadImage } = createCanvasModule({
  files: {
    'logo.png': logo,
    'Inter_400Regular.ttf': interRegular,
    'Inter_500Medium.ttf': interMedium,
    'Inter_600SemiBold.ttf': interSemiBold,
    'Inter_700Bold.ttf': interBold,
    'PlayfairDisplay_600SemiBold.ttf': playfair,
  },
  toPng,
});
