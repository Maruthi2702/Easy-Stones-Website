import { describe, it, expect } from 'vitest';
import { unknownNameAttempt, unknownNameKey, spendPasswordCheck, UNKNOWN_FAILS_BEFORE_LOCK, UNKNOWN_WINDOW_MS } from './unknownAccountGuard.ts';

const counter = () => {
  const seen: Record<string, number> = {};
  const windows: number[] = [];
  return {
    windows,
    hit: async (key: string, windowMs: number) => { windows.push(windowMs); seen[key] = (seen[key] || 0) + 1; return { hits: seen[key] }; }
  };
};

describe('unknownNameAttempt', () => {
  it('answers invalid five times, then locked, like a real account', async () => {
    const c = counter();
    const answers = [];
    for (let i = 0; i < UNKNOWN_FAILS_BEFORE_LOCK + 2; i++) answers.push(await unknownNameAttempt('nobody@example.com', c.hit));
    expect(answers).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'invalid', 'locked', 'locked']);
    expect(new Set(c.windows)).toEqual(new Set([UNKNOWN_WINDOW_MS]));
  });

  it('counts each name on its own, and spelling case or spaces do not dodge it', async () => {
    const c = counter();
    for (let i = 0; i < 6; i++) await unknownNameAttempt('Ghost', c.hit);
    expect(await unknownNameAttempt('  ghost ', c.hit)).toBe('locked');
    expect(await unknownNameAttempt('someone-else', c.hit)).toBe('invalid');
  });

  it('keeps the typed name out of the key (it may be a password)', () => {
    const key = unknownNameKey('hunter2-typed-in-the-wrong-box');
    expect(key).not.toContain('hunter2');
    expect(key.startsWith('login-unknown:')).toBe(true);
  });

  it('falls back to invalid when the counters are down', async () => {
    expect(await unknownNameAttempt('x', async () => { throw new Error('db down'); })).toBe('invalid');
  });
});

describe('spendPasswordCheck', () => {
  it('takes real bcrypt time and accepts any input', async () => {
    await spendPasswordCheck('warm-up');
    const start = performance.now();
    await spendPasswordCheck('a password');
    expect(performance.now() - start).toBeGreaterThan(20);
    await expect(spendPasswordCheck(undefined)).resolves.toBeUndefined();
  });
});
