'use client';

// «Inspiración»: nail photos under the booking wizard (never in the hero or before booking,
// Tiago 2026-12-11). Rounded, each one floating over a soft diagonal shadow and a tinted card
// offset behind it.
//
// STAND-INS: licensed Wikimedia Commons photos until Karen's own arrive. Replace the files in
// public/img/galeria (or the paths below) and GALLERY_CREDITS in the footer. The page never says
// they are her work.

import { ArrowRight, Sparkles } from 'lucide-react';

const photo = (id, alt, width, height, { big = true } = {}) => ({
  src: `/img/galeria/${id}${big ? '' : '-960'}.webp`,
  srcSet: [`/img/galeria/${id}-500.webp 500w`, `/img/galeria/${id}-960.webp 960w`, big ? `/img/galeria/${id}.webp 1280w` : null].filter(Boolean).join(', '),
  alt,
  width,
  height,
});

// stand-in: f44091211 «Nail polish brush pink», Patrik Nygren, CC BY-SA 2.0
const BRUSH = photo('f44091211', 'Pincel de esmalte fucsia goteando color', 1280, 610);
// stand-in: f25123641 «Dark violete nail polish and shimmer», Lelê Breveglieri, CC BY 2.0
const PURPLE = photo('f25123641', 'Uñas moradas con puntas de brillo junto a dos frascos de esmalte', 1280, 848);
// stand-in: f27829896 «Glitter nail polish (blue)», Romina Campos, CC BY 2.0
const GLITTER = photo('f27829896', 'Uñas azul noche con esmalte de brillo y su frasco', 1280, 853);
// stand-in: f25119209 «Nail polish for new years eve», Stefany, CC BY 2.0
const SILVER = photo('f25119209', 'Uñas en plata y azul metalizado sobre una tela blanca', 1280, 962);
// stand-in: f25244174 «Pink nail polish (4)», nerissa's ring, CC BY 2.0
const PINK = photo('f25244174', 'Frasco de esmalte fucsia con brillo', 960, 722, { big: false });

export const GALLERY_CREDITS =
  'Fotos de referencia (Wikimedia Commons): Patrik Nygren (CC BY-SA 2.0); Lelê Breveglieri, Romina Campos, Stefany y nerissa’s ring (CC BY 2.0).';

/** One photo floating over a tinted card offset diagonally behind it. */
function FloatingPhoto({ image, className = '', imgClassName = '', sizes, tilt = '' }) {
  return (
    <figure className={`group relative ${className}`}>
      <div
        aria-hidden="true"
        className={`absolute inset-0 translate-x-2.5 translate-y-3 rounded-[1.75rem] bg-gradient-to-br from-secondary/70 via-secondary/40 to-accent/30 transition-transform duration-500 ease-out group-hover:translate-x-3.5 group-hover:translate-y-4 sm:translate-x-3.5 sm:translate-y-4 ${tilt}`}
      />
      <div className="relative h-full overflow-hidden rounded-[1.75rem] bg-secondary-soft shadow-[18px_24px_44px_-20px_rgb(75_28_113/0.5)] ring-1 ring-white/60 transition duration-500 ease-out group-hover:-translate-x-0.5 group-hover:-translate-y-1.5 group-hover:shadow-[24px_32px_56px_-22px_rgb(75_28_113/0.58)]">
        <img
          src={image.src}
          srcSet={image.srcSet}
          sizes={sizes}
          alt={image.alt}
          width={image.width}
          height={image.height}
          loading="lazy"
          decoding="async"
          className={`h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03] ${imgClassName}`}
        />
      </div>
    </figure>
  );
}

export function Gallery() {
  return (
    <section className="px-4 py-14 sm:px-6 sm:py-20" aria-labelledby="inspiracion">
      <div className="mx-auto max-w-6xl">
        <div className="mx-auto max-w-2xl text-center">
          <p className="eyebrow">Inspiración</p>
          <h2 id="inspiracion" className="mt-2 text-balance font-display text-3xl font-semibold leading-tight sm:text-4xl">
            Colores para <span className="accent-word">tu próxima cita</span>
          </h2>
          <p className="mt-3 text-pretty text-base text-ink-2">Brillos, metalizados y tonos intensos. Guarda tu idea favorita y muéstramela el día de tu cita.</p>
        </div>

        <div className="mt-12 grid grid-cols-2 gap-x-5 gap-y-7 sm:gap-x-7 sm:gap-y-9 lg:grid-cols-3 lg:gap-x-9 lg:gap-y-10">
          <FloatingPhoto image={BRUSH} className="reveal col-span-2 aspect-[16/8]" sizes="(min-width: 1024px) 760px, 100vw" />
          <FloatingPhoto image={PURPLE} className="reveal col-span-2 aspect-[3/2] lg:col-span-1 lg:aspect-auto" sizes="(min-width: 1024px) 370px, 100vw" imgClassName="object-[40%_50%]" />
          <FloatingPhoto image={GLITTER} className="reveal aspect-[4/3.4]" sizes="(min-width: 1024px) 370px, 50vw" />
          <FloatingPhoto image={SILVER} className="reveal aspect-[4/3.4]" sizes="(min-width: 1024px) 370px, 50vw" imgClassName="object-[50%_60%]" />
          <FloatingPhoto image={PINK} className="reveal aspect-[4/3.4]" sizes="(min-width: 1024px) 370px, 50vw" />

          <div className="reveal relative col-span-1 lg:col-span-3">
            <div
              aria-hidden="true"
              className="absolute inset-0 translate-x-2.5 translate-y-3 rounded-[1.75rem] bg-gradient-to-br from-accent/40 to-secondary/60 sm:translate-x-3.5 sm:translate-y-4"
            />
            <div className="relative flex h-full flex-col justify-between gap-5 overflow-hidden rounded-[1.75rem] lg:flex-row lg:items-center lg:gap-8 bg-gradient-to-br from-primary via-primary to-accent p-5 text-primary-on shadow-[18px_24px_44px_-20px_rgb(75_28_113/0.55)] sm:p-8">
              <span aria-hidden="true" className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-secondary/25 blur-2xl" />
              <span className="relative grid h-11 w-11 place-items-center rounded-2xl bg-white/15" aria-hidden="true">
                <Sparkles className="h-5 w-5" />
              </span>
              <div className="relative lg:flex-1">
                <p className="font-display text-xl font-semibold leading-tight text-white sm:text-3xl">¿Ya escogiste tu color?</p>
                <p className="mt-2 hidden text-sm text-white/90 sm:block">Aparta tu hora en un minuto. Tu ticket con QR te llega al instante.</p>
              </div>
              <a
                href="#reservar"
                className="relative inline-flex min-h-[44px] w-fit items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-primary-ink shadow-lift transition hover:-translate-y-0.5 sm:px-5"
              >
                Reservar cita
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
