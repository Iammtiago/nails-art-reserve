// Phone numbers are stored as digits with country code (WhatsApp format), e.g. 584141234567.

import { DEFAULT_COUNTRY_CODE } from './constants.js';

/**
 * Normalizes a phone typed by a person.
 * - Venezuela by default: 0414-1234567, 414 1234567, 58 414 1234567 -> 584141234567
 * - Any country with a leading + or 00: +57 300 1234567 -> 573001234567
 * @returns {string|null} digits, or null when the number is not valid
 */
export function normalizePhone(input, defaultCountry = DEFAULT_COUNTRY_CODE) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const raw = String(input).trim();
  if (!raw || raw.length > 25) return null;
  if (/[^\d\s()+.-]/.test(raw)) return null;

  const international = raw.startsWith('+') || raw.startsWith('00');
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) digits = digits.slice(2);

  if (international) {
    if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
    if (digits.startsWith('58') && !isVenezuelanNational(digits.slice(2))) return null;
    return digits;
  }

  if (defaultCountry === '58') {
    if (digits.startsWith('58') && digits.length === 12 && isVenezuelanNational(digits.slice(2))) return digits;
    if (digits.length === 11 && digits.startsWith('0') && isVenezuelanNational(digits.slice(1))) return `58${digits.slice(1)}`;
    if (digits.length === 10 && isVenezuelanNational(digits)) return `58${digits}`;
    return null;
  }

  if (/^\d{7,12}$/.test(digits)) return `${defaultCountry}${digits.replace(/^0+/, '')}`;
  return null;
}

/**
 * One spelling per WhatsApp account, folded the same way Evolution API builds the chat id, so
 * every per-number limit sees one number. Mexico/Argentina: 13 digits lose the digit after the
 * country code (+52 1 55…, +54 9 11…). Brazil: 13 digits lose the extra mobile digit when
 * Evolution drops it (area code 31+ and the number starting with 7-9).
 * Only for limits and counting: phones are stored as typed (normalizePhone), so appointments
 * and clients saved before keep matching.
 */
export function whatsappCanonical(digits) {
  const d = String(digits || '');
  if ((d.startsWith('52') || d.startsWith('54')) && d.length === 13) return d.slice(0, 2) + d.slice(3);
  const br = /^55(\d{2})\d(\d{8})$/.exec(d);
  if (br && Number(br[1]) >= 31 && Number(br[2][0]) >= 7) return `55${br[1]}${br[2]}`;
  return d;
}

/** Every stored spelling that is the same WhatsApp account as `digits` (see whatsappCanonical). */
export function whatsappSpellings(digits) {
  const canonical = whatsappCanonical(digits);
  const spellings = new Set([canonical, String(digits || '')]);
  const tenDigits = Array.from({ length: 10 }, (_, i) => String(i));
  if ((canonical.startsWith('52') || canonical.startsWith('54')) && canonical.length === 12) {
    for (const x of tenDigits) spellings.add(canonical.slice(0, 2) + x + canonical.slice(2));
  }
  const br = /^55(\d{2})(\d{8})$/.exec(canonical);
  if (br && Number(br[1]) >= 31 && Number(br[2][0]) >= 7) {
    for (const x of tenDigits) spellings.add(`55${br[1]}${x}${br[2]}`);
  }
  return [...spellings].filter(Boolean);
}

/** 10 national digits: mobile 4XX or landline 2XX. */
function isVenezuelanNational(national) {
  return /^[24]\d{9}$/.test(national);
}

/** 584147368595 -> +58 414-736-8595 */
export function formatPhone(digits) {
  if (!digits) return '';
  const d = String(digits);
  if (d.startsWith('58') && d.length === 12) return `+58 ${d.slice(2, 5)}-${d.slice(5, 8)}-${d.slice(8)}`;
  if (d.startsWith('57') && d.length === 12) return `+57 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return `+${d}`;
}

export const PHONE_HINT = 'Ejemplo: 0414 123 4567. Si es de otro país, empieza con + y el código.';
