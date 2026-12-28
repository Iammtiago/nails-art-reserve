// Same functions as @napi-rs/canvas (only the ones server/lib/ticket-image.js calls) on top of
// svg-canvas.js, for the runtimes that cannot load that native module.
// Pure too: whoever calls gives the files and the way to make the PNG.

import path from 'node:path';
import opentype from 'opentype.js';
import { SvgContext } from './svg-canvas.js';

/** Weight of each font file, as its name says («Inter_600SemiBold.ttf»). */
const WEIGHT = /_(\d{3})/;

function imageType(bytes) {
  const start = Buffer.from(bytes.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\x89PNG')) return 'png';
  if (start.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'webp';
  return null;
}

/** Width and height, which the drawing needs to place the logo. */
function imageSize(bytes, type) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'png') return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (type === 'jpeg') {
    let at = 2;
    while (at + 9 < data.length) {
      const marker = data[at + 1];
      // SOF0…SOF15 carry the size; C4, C8 and CC are other things in the same range.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
      }
      at += 2 + data.readUInt16BE(at + 2);
    }
  }
  throw new Error('image size not found');
}

/**
 * @param {{ files: Record<string, ArrayBuffer|Uint8Array>, toPng: (svg: string) => Promise<Uint8Array> }} p
 *   files: the fonts and the default logo, by file name.
 */
export function createCanvasModule({ files, toPng }) {
  const fonts = new Map();
  const bytesOf = (file) => {
    const found = files[path.basename(String(file))];
    if (!found) return null;
    return found instanceof Uint8Array ? found : new Uint8Array(found);
  };
  const fontFor = (weight, family) => {
    const name = family.split(',')[0].trim().replace(/^["']|["']$/g, '');
    const font = fonts.get(`${name}:${weight}`);
    if (!font) throw new Error(`font not registered: ${name} ${weight}`);
    return font;
  };

  return {
    GlobalFonts: {
      registerFromPath(file, family) {
        const bytes = bytesOf(file);
        const weight = WEIGHT.exec(path.basename(file))?.[1];
        if (!bytes || !weight) return false;
        fonts.set(`${family}:${weight}`, opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
        return true;
      },
    },

    /** @param {string|Uint8Array} source a path to a bundled file, or the bytes of an image */
    async loadImage(source) {
      const bytes = typeof source === 'string' ? bytesOf(source) : source;
      const type = bytes && imageType(bytes);
      if (!type) throw new Error('image not supported');
      return { ...imageSize(bytes, type), href: `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}` };
    },

    createCanvas(width, height) {
      const context = new SvgContext(width, height, fontFor);
      return { getContext: () => context, encode: async () => Buffer.from(await toPng(context.toSvg())) };
    },
  };
}
