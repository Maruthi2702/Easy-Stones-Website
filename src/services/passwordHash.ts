/**
 * Password hashing, in one place (2026-12-04, from the security review).
 *
 * Every password in the app (staff, customers, suppliers) used to be hashed and
 * checked with `bcryptjs`, which is plain JavaScript: each sign-in or password
 * change held the whole server still for ~130 ms (and ~450 ms at a stronger
 * setting). This uses Node's own `crypto.argon2` (Node 24.7+, no extra package
 * to build for Lambda), which runs on a worker thread and is the algorithm
 * OWASP recommends.
 *
 * Old hashes keep working: `verifyPassword` reads either kind. `needsRehash`
 * says when a hash that just checked out should be replaced (a bcrypt one, or
 * an argon2 one with weaker settings than today's), which the sign-in routes do
 * once, right after a correct password.
 *
 * **Switched on by `PASSWORD_HASH=argon2id`** (Render env var). Until then new
 * hashes are still bcrypt, so a deploy can reach every instance — able to *read*
 * argon2 — before any argon2 hash exists to confuse one still running the old
 * code. Turning it off again stops new argon2 hashes; the ones already written
 * keep working as long as this code is deployed.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

// OWASP's argon2id minimum: 19 MiB of memory, 2 passes, 1 lane.
export const ARGON2_PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } as const;
const SALT_BYTES = 16;
/** bcrypt only reads 72 bytes anyway; no password needs more than this, and a megabyte "password" is an attack. */
export const MAX_PASSWORD_LENGTH = 1024;

type Argon2 = (algorithm: 'argon2id', params: Record<string, unknown>, cb: (err: Error | null, out: Buffer) => void) => void;
const nativeArgon2 = (): Argon2 | null => {
  const fn = (crypto as unknown as { argon2?: Argon2 }).argon2;
  return typeof fn === 'function' ? fn : null;
};

const argon2 = (password: string, salt: Buffer, p: { memory: number; passes: number; parallelism: number; tagLength: number }) =>
  new Promise<Buffer>((resolve, reject) => {
    const fn = nativeArgon2();
    if (!fn) return reject(new Error('This Node has no crypto.argon2'));
    fn('argon2id', { message: Buffer.from(password, 'utf8'), nonce: salt, ...p }, (err, out) => (err ? reject(err) : resolve(out)));
  });

const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');

/** True when new passwords are stored as argon2id (the env var is on, and this Node can). */
export const argon2Enabled = () => process.env.PASSWORD_HASH === 'argon2id' && nativeArgon2() !== null;

export const isArgon2 = (stored: string | null | undefined) => typeof stored === 'string' && stored.startsWith('$argon2id$');
export const isBcrypt = (stored: string | null | undefined) => typeof stored === 'string' && /^\$2[aby]\$/.test(stored);

/** Makes the stored form of a password. */
export async function hashPassword(password: string): Promise<string> {
  // Like bcrypt, refuse what isn't text (a missing password must never become the word "undefined").
  if (typeof password !== 'string') throw new Error(`Illegal arguments: ${typeof password}`);
  const text = password;
  if (!argon2Enabled()) return bcrypt.hash(text, await bcrypt.genSalt(10));
  const salt = crypto.randomBytes(SALT_BYTES);
  const tag = await argon2(text, salt, ARGON2_PARAMS);
  const { memory, passes, parallelism } = ARGON2_PARAMS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(tag)}`;
}

type Parsed = { memory: number; passes: number; parallelism: number; salt: Buffer; tag: Buffer };
function parseArgon2(stored: string): Parsed | null {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(stored);
  if (!m) return null;
  const tag = Buffer.from(m[5], 'base64');
  return { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), salt: Buffer.from(m[4], 'base64'), tag };
}

/** Does `password` match the stored hash? Reads bcrypt and argon2id; anything else, or no hash, is false. */
export async function verifyPassword(password: unknown, stored: string | null | undefined): Promise<boolean> {
  if (typeof password !== 'string' || !stored || password.length > MAX_PASSWORD_LENGTH) return false;
  if (isArgon2(stored)) {
    const p = parseArgon2(stored);
    // A stored hash that asks for absurd work is corrupt or hostile: don't run it.
    if (!p || p.memory > 262144 || p.passes > 10 || p.parallelism > 8 || p.tag.length < 16 || p.tag.length > 64) return false;
    try {
      const tag = await argon2(password, p.salt, { memory: p.memory, passes: p.passes, parallelism: p.parallelism, tagLength: p.tag.length });
      return crypto.timingSafeEqual(tag, p.tag);
    } catch {
      return false;
    }
  }
  if (isBcrypt(stored)) {
    try { return await bcrypt.compare(password, stored); } catch { return false; }
  }
  return false;
}

/**
 * True when a hash that just matched should be replaced with a current one:
 * only once argon2id is switched on, and only for bcrypt or weaker argon2.
 */
export function needsRehash(stored: string | null | undefined): boolean {
  if (!argon2Enabled() || !stored) return false;
  if (isBcrypt(stored)) return true;
  const p = isArgon2(stored) ? parseArgon2(stored) : null;
  if (!p) return false;
  return p.memory < ARGON2_PARAMS.memory || p.passes < ARGON2_PARAMS.passes;
}

/**
 * After a correct password: a new hash to store in place of `stored`, or null
 * when it is already current. Never throws — sign-in must not fail over this.
 */
export async function upgradedHash(password: string, stored: string | null | undefined): Promise<string | null> {
  try {
    return needsRehash(stored) ? await hashPassword(password) : null;
  } catch {
    return null;
  }
}
