import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { hashPassword, verifyPassword, needsRehash, upgradedHash, isArgon2, isBcrypt, argon2Enabled, ARGON2_PARAMS, MAX_PASSWORD_LENGTH } from './passwordHash.ts';

const on = () => { process.env.PASSWORD_HASH = 'argon2id'; };
afterEach(() => { delete process.env.PASSWORD_HASH; });

describe('while the switch is off (the default)', () => {
  it('still makes bcrypt, and checks it', async () => {
    const h = await hashPassword('correct horse');
    expect(isBcrypt(h)).toBe(true);
    expect(await verifyPassword('correct horse', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
  it('never asks for a rehash', async () => {
    const old = await bcrypt.hash('pw-12345', 10);
    expect(needsRehash(old)).toBe(false);
    expect(await upgradedHash('pw-12345', old)).toBeNull();
  });
  it('can already read an argon2 hash made once it is on', async () => {
    on();
    const h = await hashPassword('later-pass');
    delete process.env.PASSWORD_HASH;
    expect(isArgon2(h)).toBe(true);
    expect(await verifyPassword('later-pass', h)).toBe(true);
  });
});

describe('with PASSWORD_HASH=argon2id', () => {
  it('makes a standard argon2id string with random salt', async () => {
    on();
    expect(argon2Enabled()).toBe(true);
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword('same-password', a)).toBe(true);
    expect(await verifyPassword('same-passwor', a)).toBe(false);
    expect(await verifyPassword('', a)).toBe(false);
  });

  it('handles non-ASCII passwords and spaces', async () => {
    on();
    const h = await hashPassword('pässwörd 密码 🔑');
    expect(await verifyPassword('pässwörd 密码 🔑', h)).toBe(true);
    expect(await verifyPassword('passwörd 密码 🔑', h)).toBe(false);
  });

  it('writes the standard encoding: the salt and tag decode and match crypto.argon2Sync', async () => {
    on();
    const h = await hashPassword('reference');
    const [, , , , salt, tag] = h.split('$');
    const expected = crypto.argon2Sync('argon2id', {
      message: Buffer.from('reference'), nonce: Buffer.from(salt, 'base64'),
      memory: ARGON2_PARAMS.memory, passes: ARGON2_PARAMS.passes, parallelism: ARGON2_PARAMS.parallelism, tagLength: ARGON2_PARAMS.tagLength
    });
    expect(Buffer.from(tag, 'base64').equals(expected)).toBe(true);
  });

  it('flags bcrypt hashes and weaker argon2 for a rehash, not a current one', async () => {
    on();
    const old = await bcrypt.hash('pw-12345', 10);
    expect(needsRehash(old)).toBe(true);
    const current = await hashPassword('pw-12345');
    expect(needsRehash(current)).toBe(false);
    expect(needsRehash(current.replace(`m=${ARGON2_PARAMS.memory}`, 'm=4096'))).toBe(true);
    expect(needsRehash('')).toBe(false);
    expect(needsRehash(null)).toBe(false);
  });

  it('upgradedHash makes a new argon2 hash that checks out, or null when current', async () => {
    on();
    const old = await bcrypt.hash('pw-12345', 10);
    const next = await upgradedHash('pw-12345', old);
    expect(next && isArgon2(next)).toBe(true);
    expect(await verifyPassword('pw-12345', next!)).toBe(true);
    expect(await upgradedHash('pw-12345', next)).toBeNull();
  });
});

describe('hashPassword refuses what is not text', () => {
  it('undefined, null and numbers throw instead of becoming a password', async () => {
    for (const bad of [undefined, null, 123]) await expect(hashPassword(bad as never)).rejects.toThrow(/Illegal arguments/);
  });
});

describe('verifyPassword refuses what it should', () => {
  it('no hash, an unknown format, a non-string, or an oversized password', async () => {
    on();
    expect(await verifyPassword('x', '')).toBe(false);
    expect(await verifyPassword('x', null)).toBe(false);
    expect(await verifyPassword('x', 'plaintext-not-a-hash')).toBe(false);
    expect(await verifyPassword(undefined, await bcrypt.hash('x', 4))).toBe(false);
    expect(await verifyPassword(12345, await bcrypt.hash('12345', 4))).toBe(false);
    const h = await hashPassword('x');
    expect(await verifyPassword('x'.repeat(MAX_PASSWORD_LENGTH + 1), h)).toBe(false);
  });

  it('a stored argon2 hash that asks for absurd work, or is malformed, is not run', async () => {
    on();
    const h = await hashPassword('x');
    const hostile = h.replace('m=19456,t=2,p=1', 'm=4000000,t=2,p=1');
    expect(await verifyPassword('x', hostile)).toBe(false);
    expect(await verifyPassword('x', h.replace('t=2', 't=99'))).toBe(false);
    expect(await verifyPassword('x', '$argon2id$v=19$m=19456,t=2,p=1$%%%$%%%')).toBe(false);
  });
});
