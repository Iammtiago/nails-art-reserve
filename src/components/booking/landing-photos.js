// Photographs of the public landing.
// STAND-INS: every frame below is a licensed Wikimedia Commons photograph standing in for Karen's own
// work until her photographs arrive. Replace the files in public/assets/img (same names, or update the
// paths here) and the credits line in SiteFooter. Nothing on the page labels them.

const img = (id, w, h, alt, opts = {}) => ({
  src: `/assets/img/photo-${id}${opts.big === false ? '-960' : ''}.webp`,
  srcSet: [`/assets/img/photo-${id}-500.webp 500w`, `/assets/img/photo-${id}-960.webp 960w`, opts.big === false ? null : `/assets/img/photo-${id}.webp 1280w`]
    .filter(Boolean)
    .join(', '),
  width: w,
  height: h,
  alt,
});

export const PHOTOS = {
  // stand-in: f78564686, «Polished purple nails with nail art on», Köttbulleledaren, CC BY-SA 4.0
  heroLead: img('f78564686', 1280, 1422, 'Uñas pintadas de morado intenso con brillo, junto a dos frascos de esmalte'),
  // stand-in: f102508151, «Acrylic nail art with crystal», Ajls1111, CC BY-SA 4.0
  heroLilac: img('f102508151', 1280, 1707, 'Uñas lila con una flor pintada a mano y un cristal en el anular'),
  // stand-in: f25123641, «Dark violete nail polish and shimmer», Lelê Breveglieri, CC BY 2.0
  heroShimmer: img('f25123641', 1280, 848, 'Uñas violeta oscuro con destellos de brillo'),
  // stand-in: f53952729, «Extensões de Gel French Nail com Nail Art», Nunolupus, CC BY-SA 4.0
  visit: img('f53952729', 1280, 848, 'Uñas largas en gel con francesa y diseño pintado'),
  // stand-in: f102310929, «French Manicure with Glitter nail art on ring finger», Theknowhau, CC BY-SA 4.0
  french: img('f102310929', 1280, 1707, 'Manicura francesa con el anular cubierto de brillo'),
  // stand-in: f27829896, «Glitter nail polish (blue)», Romina Campos, CC BY 2.0
  glitter: img('f27829896', 1280, 853, 'Uñas azul noche con esmalte de brillo y su frasco'),
  // stand-in: f25119209, «Nail polish for new years eve», Stefany, CC BY 2.0
  silver: img('f25119209', 1280, 962, 'Uñas en plata y azul metalizado sobre una tela blanca'),
  // stand-in: f25244174, «Pink nail polish (4)», nerissa's ring, CC BY 2.0
  pink: img('f25244174', 960, 722, 'Frasco de esmalte fucsia con brillo', { big: false }),
  // stand-in: f44091211, «Nail polish brush pink», Patrik Nygren, CC BY-SA 2.0
  brush: img('f44091211', 1280, 610, 'Pincel de esmalte rosado goteando color'),
  // stand-in: f124312193, «Base coat of nail polish», Espejop2319, CC BY-SA 4.0
  natural: img('f124312193', 1280, 962, 'Manos con uñas naturales recién limadas y capa base'),
};

export const PHOTO_CREDITS =
  'Fotos de referencia (Wikimedia Commons): Köttbulleledaren, Ajls1111, Nunolupus, Theknowhau, Espejop2319 (CC BY-SA 4.0); Patrik Nygren (CC BY-SA 2.0); Lelê Breveglieri, Romina Campos, Stefany, nerissa’s ring (CC BY 2.0).';
