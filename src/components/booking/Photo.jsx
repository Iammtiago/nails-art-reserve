/* eslint-disable @next/next/no-img-element */
// A landing photograph in a square-cornered frame (kit class .pl-photo). Stand-ins: see landing-photos.js.

export function Photo({ photo, ratio, sizes = '(max-width: 1023px) 100vw, 50vw', eager = false, className = '', moment, style }) {
  return (
    <figure className={`pl-photo ${className}`} style={{ ...(ratio ? { '--pl-r': ratio } : null), ...style }} {...(moment ? { 'data-moment': moment } : {})}>
      <img
        src={photo.src}
        srcSet={photo.srcSet}
        sizes={sizes}
        width={photo.width}
        height={photo.height}
        alt={photo.alt}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : undefined}
        decoding="async"
        data-source="stand-in"
        data-subject="stand-in"
      />
    </figure>
  );
}
