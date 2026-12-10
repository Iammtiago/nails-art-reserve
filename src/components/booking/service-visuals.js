// Icon for a service card, picked from the service name the admin wrote (nothing hard-coded per service).
import { Brush, Footprints, Gem, Hand, Palette, Sparkles } from 'lucide-react';

const RULES = [
  [/pedi|pies|pie\b/i, Footprints],
  [/acr[ií]l|gel|poli|extensi|esculp|u[ñn]as? largas/i, Gem],
  [/dise[ñn]o|arte|decora|nail art|pintad/i, Palette],
  [/retir|limp|esmalt|semi/i, Brush],
  [/mani/i, Hand],
];

export function serviceIcon(name = '') {
  for (const [re, Icon] of RULES) if (re.test(name)) return Icon;
  return Sparkles;
}
