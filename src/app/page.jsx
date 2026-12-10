import { Rethink_Sans } from 'next/font/google';
import { headers } from 'next/headers';
import { BookingApp } from '@/components/booking/BookingApp';
import { KitScripts } from '@/components/booking/KitScripts';
import { getPublicSettings } from '@/lib/server-settings';

// Landing type (taste-skill deal: pairing «rethink», set heavy so the headline reads clearly).
const rethink = Rethink_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], display: 'swap' });

// Page-kind metas the design kit and its checker read (public landing only).
export const metadata = {
  other: { 'site-kind': 'other', 'page-type': 'place', 'page-kind': 'place' },
};

// Runs before paint: marks <html> for the landing kit (public/assets) and arms the hero entrance.
const HTML_SETUP = `(function(){var h=document.documentElement;h.dataset.type='place';h.dataset.radius='soft';h.dataset.buttons='solid';h.classList.add('m-enter','mo-js');setTimeout(function(){h.classList.add('m-enter-done')},700);setTimeout(function(){h.classList.add('mo-safe')},2500)})();`;

export default async function HomePage() {
  const nonce = (await headers()).get('x-nonce') || undefined;
  const { settings } = await getPublicSettings();
  const fontFamily = rethink.style.fontFamily;
  return (
    <>
      {/* The landing kit (public/assets) is loaded only on this page, so the admin never sees it. */}
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: HTML_SETUP }} />
      <link rel="stylesheet" href="/assets/system.css" />
      <link rel="stylesheet" href="/assets/motion/motion.css" />
      <link rel="stylesheet" href="/assets/landing.css" />
      <style nonce={nonce}>{`html[data-type="place"]{--font-display:${fontFamily};--font-text:${fontFamily};}`}</style>
      <BookingApp initialSettings={settings} />
      <KitScripts />
    </>
  );
}
