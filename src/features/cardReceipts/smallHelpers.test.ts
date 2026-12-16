// @vitest-environment jsdom
// The card Add receipt opens on (remembered per person on this device), the bank's name, and a file's fingerprint (same bytes, same
// answer; nothing when the browser can't work it out).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bankName, lastCardFor, rememberCard } from './cardChoice';
import { fingerprintOf } from './receiptFingerprint';

const cards = [{ _id: 'c1' }, { _id: 'c2' }] as never;
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('lastCardFor / rememberCard', () => {
  it('opens on the card last chosen, if they still hold it, else their first', () => {
    expect(lastCardFor('u1', cards)).toBe('c1');
    rememberCard('u1', 'c2');
    expect(lastCardFor('u1', cards)).toBe('c2');
    rememberCard('u1', 'gone');
    expect(lastCardFor('u1', cards)).toBe('c1');
  });
  it('is kept per person', () => {
    rememberCard('u1', 'c2');
    expect(lastCardFor('u2', cards)).toBe('c1');
  });
  it('is blank with no cards', () => { expect(lastCardFor('u1', [])).toBe(''); });
  it('works without storage (a private window)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => rememberCard('u1', 'c2')).not.toThrow();
    expect(lastCardFor('u1', cards)).toBe('c1');
  });
});

describe('bankName', () => {
  it('names the two banks and calls anything else a card', () => {
    expect(bankName('amex')).toBe('Amex');
    expect(bankName('encore')).toBe('Encore');
    expect(bankName('other')).toBe('Card');
  });
});

describe('fingerprintOf', () => {
  it('is the SHA-256 in hex, the same for the same bytes', async () => {
    const a = await fingerprintOf(new Blob(['hello']));
    expect(a).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    expect(await fingerprintOf(new Blob(['hello']))).toBe(a);
    expect(await fingerprintOf(new Blob(['hello!']))).not.toBe(a);
  });
  it('is blank when the browser has no Web Crypto', async () => {
    vi.stubGlobal('crypto', undefined);
    try { expect(await fingerprintOf(new Blob(['x']))).toBe(''); } finally { vi.unstubAllGlobals(); }
  });
  it('is blank when the file cannot be read', async () => {
    const broken = { arrayBuffer: async () => { throw new Error('unreadable'); } } as unknown as Blob;
    expect(await fingerprintOf(broken)).toBe('');
  });
});
