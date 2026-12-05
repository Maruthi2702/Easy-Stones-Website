/**
 * Sign-in for a name that matches no account behaves like one that does
 * (2026-12-04, from the security review). Two differences used to tell an
 * attacker which usernames exist:
 *
 *  - timing: an unknown name answered at once, a real one after the ~130 ms
 *    password check. `spendPasswordCheck` does the same work for an unknown
 *    name.
 *  - locking: five wrong passwords lock a real account (423 "Account locked"),
 *    but an unknown name only ever got 401. `unknownNameAttempt` counts the
 *    tries per name, shared by every server instance, and answers 423 from the
 *    sixth, as a real account would. The name is stored hashed — people type
 *    passwords into the username box.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import * as counters from '../db/rateLimits/index.ts';

export const UNKNOWN_FAILS_BEFORE_LOCK = 5; // the real account lock's 5
export const UNKNOWN_WINDOW_MS = 15 * 60 * 1000; // the real lock's 15 minutes

type Hit = (key: string, windowMs: number) => Promise<{ hits: number }>;

export const unknownNameKey = (identifier: string) =>
  `login-unknown:${crypto.createHash('sha256').update(String(identifier).trim().toLowerCase()).digest('hex').slice(0, 32)}`;

/** 'invalid' for the first five tries at a name nobody has, 'locked' after, like a real account. */
export async function unknownNameAttempt(identifier: string, hit: Hit = counters.hit): Promise<'invalid' | 'locked'> {
  try {
    const { hits } = await hit(unknownNameKey(identifier), UNKNOWN_WINDOW_MS);
    return hits > UNKNOWN_FAILS_BEFORE_LOCK ? 'locked' : 'invalid';
  } catch {
    // The counters are down: answer as before rather than fail a sign-in over it.
    return 'invalid';
  }
}

// bcrypt, because that is what nearly every stored password still is. Once
// PASSWORD_HASH=argon2id has been on long enough for people to sign in and be
// upgraded, switch this to hashPassword() so the unknown-name time matches.
let dummyHash: Promise<string> | null = null;

/** The same bcrypt work a real password check does, for a name that matched nobody. */
export async function spendPasswordCheck(password: unknown): Promise<void> {
  dummyHash ??= bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
  await bcrypt.compare(typeof password === 'string' ? password : '', await dummyHash);
}
