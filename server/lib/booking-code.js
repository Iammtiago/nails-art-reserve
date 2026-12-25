import { randomInt } from 'node:crypto';
import { BOOKING_CODE_ALPHABET, BOOKING_CODE_LENGTH } from '../../shared/constants.js';
import { GOLD_CODE_LENGTH } from '../../shared/loyalty.js';

function randomCode(length) {
  let code = '';
  for (let i = 0; i < length; i += 1) code += BOOKING_CODE_ALPHABET[randomInt(BOOKING_CODE_ALPHABET.length)];
  return code;
}

/** Cryptographically random 6-char code without ambiguous characters, e.g. NA84K2. */
export const generateBookingCode = () => randomCode(BOOKING_CODE_LENGTH);

/** Code of a golden ticket: longer, so it is never mistaken for a booking. */
export const generateGoldCode = () => randomCode(GOLD_CODE_LENGTH);
