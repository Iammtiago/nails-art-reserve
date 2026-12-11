import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderTicketPng } from '../lib/ticket-image.js';

/** Width and height from a PNG's IHDR chunk. */
function pngSize(buffer) {
  assert.equal(buffer.subarray(1, 4).toString('latin1'), 'PNG', 'a PNG file');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const appointment = {
  bookingCode: 'XYHNRS',
  clientName: 'Iraima',
  serviceName: 'Manicura con esmaltado semipermanente',
  date: '2026-12-07',
  timeSlot: '09:00',
  endTime: '10:00',
};

describe('ticket image for WhatsApp', () => {
  it('draws the «Comprobante de cita» at the size of «Descargar ticket»', async () => {
    const png = await renderTicketPng({
      appointment,
      settings: { businessName: 'Nails Art', instagramUrl: 'https://www.instagram.com/nailsart.sc', logoUrl: '/logo.png' },
      qrText: 'https://nails-art.test/admin/escanear?codigo=XYHNRS',
    });
    assert.ok(Buffer.isBuffer(png));
    assert.deepEqual(pngSize(png), { width: 1080, height: 1620 });
    assert.ok(png.length > 40_000, 'a full ticket, not an empty canvas');
  });

  it('still draws it with an uploaded logo, a palette of her own and a logo it cannot read', async () => {
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    for (const logoUrl of [`data:image/png;base64,${tinyPng}`, 'data:image/png;base64,AAAA', 'https://example.com/logo.png', '/../package.json']) {
      const png = await renderTicketPng({
        appointment,
        settings: { businessName: 'Otro Salón', logoUrl, themeColors: { primary: '#0E5A4F', secondary: '#B8E0D2', accent: '#1F8A70', background: '#F2FBF7', text: '#0B2E28' } },
        qrText: 'https://nails-art.test/admin/escanear?codigo=XYHNRS',
      });
      assert.deepEqual(pngSize(png), { width: 1080, height: 1620 }, logoUrl);
    }
  });
});
