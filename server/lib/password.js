// Password hashing with bcrypt, at the cost shared by every Arcus platform.
// Accounts created before 2026-12-31 may still hold scrypt$N$r$p$salt$hash (base64url): it is only read.

import { scrypt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PASSWORD_MAX_BYTES } from '../../shared/constants.js';

const KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const rounds = () => (process.env.NODE_ENV === 'test' ? 4 : 12);
const normalize = (password) => password.normalize('NFKC');
// bcrypt only reads the first 72 bytes: longer passwords are refused instead of cut in silence.
const tooLong = (password) => Buffer.byteLength(normalize(password), 'utf8') > PASSWORD_MAX_BYTES;

function derive(password, salt, params) {
  return new Promise((resolve, reject) => {
    scrypt(normalize(password), salt, KEY_LENGTH, params, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password) {
  if (tooLong(password)) throw new RangeError(`Password over ${PASSWORD_MAX_BYTES} bytes`);
  return bcrypt.hash(normalize(password), rounds());
}

/**
 * The hash to keep after a correct sign-in when the stored one is scrypt or has another cost, or null.
 * Save it only over the hash that was checked: a password changed meanwhile wins.
 */
export async function newerHash(password, stored) {
  if (stored.startsWith('$2') && bcrypt.getRounds(stored) === rounds()) return null;
  return tooLong(password) ? null : hashPassword(password);
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  if (stored.startsWith('$2')) {
    const same = await bcrypt.compare(normalize(password), stored);
    return same && !tooLong(password);
  }
  const [scheme, N, r, p, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64url');
  const key = await derive(password, Buffer.from(saltB64, 'base64url'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT_MAXMEM,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Same work whether the user exists or not, so timing does not reveal valid usernames. */
let dummyHash = null;
export async function burnPasswordCheck(password) {
  if (!dummyHash) dummyHash = await hashPassword('dummy-password-for-timing');
  await verifyPassword(password, dummyHash);
  return false;
}

/** Constant-time comparison of two secrets of any length. */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  const len = Math.max(ba.length, bb.length, 1);
  const pa = Buffer.alloc(len);
  const pb = Buffer.alloc(len);
  ba.copy(pa);
  bb.copy(pb);
  return timingSafeEqual(pa, pb) && ba.length === bb.length;
}
