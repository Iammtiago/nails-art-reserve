// Passwords are written with bcrypt; the scrypt ones saved before 2026-12-31 still work and are replaced on sign-in.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import request from 'supertest';
import { CSRF, startTestApp, stopTestApp } from './helpers.js';
import { accountSchema } from '../../shared/schemas.js';
import { hashPassword, newerHash, verifyPassword } from '../lib/password.js';

const PASSWORD = 'clave-de-prueba-ñ';
const legacyHash = (password) => {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 });
  return ['scrypt', 16384, 8, 1, salt.toString('base64url'), key.toString('base64url')].join('$');
};

let app;
before(async () => {
  app = await startTestApp();
});
after(stopTestApp);

describe('password hashes', () => {
  it('writes bcrypt with cost 12 outside the tests', async () => {
    process.env.NODE_ENV = 'production';
    try {
      const hash = await hashPassword(PASSWORD);
      assert.match(hash, /^\$2b\$12\$/);
      assert.equal(await verifyPassword(PASSWORD, hash), true);
      assert.equal(await verifyPassword('otra', hash), false);
      assert.equal(await newerHash(PASSWORD, hash), null);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('refuses what bcrypt would cut: more than 72 bytes', async () => {
    const long = 'ñ'.repeat(37);
    await assert.rejects(hashPassword(long), RangeError);
    assert.equal(await verifyPassword(`${'a'.repeat(72)}b`, await hashPassword('a'.repeat(72))), false);
    assert.equal(accountSchema.safeParse({ username: 'larga', password: long, passwordConfirm: long }).success, false);
    // An old account with such a password keeps its scrypt hash.
    assert.equal(await verifyPassword(long, legacyHash(long)), true);
    assert.equal(await newerHash(long, legacyHash(long)), null);
  });

  it('an account with a scrypt hash signs in, gets a bcrypt one and keeps the session', async () => {
    const { AdminUser } = await import('../models/index.js');
    const { _id } = await AdminUser.create({ username: 'antigua', passwordHash: legacyHash(PASSWORD), role: 'superadmin' });
    const agent = request.agent(app);
    const signIn = (who, password) => who.post('/api/auth/login').set(CSRF).send({ username: 'antigua', password });
    assert.equal((await signIn(request(app), 'mala')).status, 401);
    assert.match((await AdminUser.findById(_id).lean()).passwordHash, /^scrypt\$/, 'a wrong password changes nothing');
    assert.equal((await signIn(agent, PASSWORD)).status, 200);
    assert.match((await AdminUser.findById(_id).lean()).passwordHash, /^\$2b\$/);
    assert.equal((await agent.get('/api/admin/accounts')).status, 200, 'the session belongs to the new hash');
    assert.equal((await signIn(request(app), PASSWORD)).status, 200);
  });
});
