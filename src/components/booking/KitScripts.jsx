'use client';

import { useEffect } from 'react';

// Loads the landing kit's scripts (public/assets) once React has hydrated, so the kit's DOM changes
// (classes, data attributes) never race the hydration. CSP: scripts created by a trusted script are
// allowed by 'strict-dynamic'.
const SCRIPTS = ['/assets/system.js', '/assets/motion/motion.js'];

export function KitScripts() {
  useEffect(() => {
    for (const src of SCRIPTS) {
      if (document.querySelector(`script[src="${src}"]`)) continue;
      const script = document.createElement('script');
      script.type = 'module';
      script.src = src;
      document.body.appendChild(script);
    }
  }, []);
  return null;
}
