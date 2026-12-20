import { describe, expect, it, vi } from 'vitest';
import {
  addEntry, lease, LEASE_MS, markReady, markRetry, nextToSend, OUTBOX_MAX, outboxKey, parseOutbox, readOutbox, readyEntries, removeEntry,
  retryDelay, RETRY_MAX_MS, turnFor, validEntry, writeOutbox
} from './easyOutbox';
import type { OutboxEntry } from './easyOutbox';

const id = (n: number) => n.toString(16).padStart(24, '0');
const entry = (n: number, over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  id: id(n), userId: 'u1', createdAt: 1000 + n, day: '2026-12-20', said: ['we dropped samples'], customer: null, typeName: '', draft: null,
  reading: null, state: 'waiting', attempts: 0, nextTryAt: 0, leaseUntil: 0, ...over
});
const DRAFT = { customerQuery: 'Summit', cityHint: '', visitType: 'Quick Note', visitDate: '', notes: 'n', outcome: '', followUp: '', followUpDate: '' };

describe('keeping words with no signal', () => {
  it('keeps entries oldest first, replaces one with the same id, and refuses past the limit', () => {
    let list = addEntry([], entry(2)).list;
    list = addEntry(list, entry(1)).list;
    expect(list.map((e) => e.id)).toEqual([id(1), id(2)]);
    expect(addEntry(list, entry(1, { said: ['again'] })).list.find((e) => e.id === id(1))!.said).toEqual(['again']);
    const full = Array.from({ length: OUTBOX_MAX }, (_, i) => entry(i + 10));
    const r = addEntry(full, entry(99));
    expect(r.ok).toBe(false);
    expect(r.list).toHaveLength(OUTBOX_MAX);
    expect(addEntry(full, entry(10, { said: ['changed'] })).ok).toBe(true);
  });
  it('sends the oldest due one, retries one whose sender stopped mid-send, and waits longer each time', () => {
    const now = 5_000_000;
    let list = [entry(1), entry(2)];
    expect(nextToSend(list, now)!.id).toBe(id(1));
    list = lease(list, id(1), now);
    expect(list[0]).toMatchObject({ state: 'sending', attempts: 1, leaseUntil: now + LEASE_MS });
    expect(nextToSend(list, now)!.id).toBe(id(2));
    expect(nextToSend([list[0]], now + LEASE_MS)!.id).toBe(id(1)); // the app was closed mid-send
    list = markRetry(list, id(1), now);
    expect(list[0]).toMatchObject({ state: 'waiting', nextTryAt: now + 60_000 });
    expect(nextToSend([list[0]], now)).toBeNull();
    expect(retryDelay(1)).toBe(60_000);
    expect(retryDelay(3)).toBe(240_000);
    expect(retryDelay(50)).toBe(RETRY_MAX_MS);
  });
  it('a filled card is ready, is never sent again, and goes once saved', () => {
    let list = markReady([entry(1), entry(2)], id(1), DRAFT);
    expect(readyEntries(list).map((e) => e.id)).toEqual([id(1)]);
    expect(nextToSend(list, Date.now())!.id).toBe(id(2));
    list = removeEntry(list, id(1));
    expect(list.map((e) => e.id)).toEqual([id(2)]);
  });
  it('sends what was already picked with the words, as a story when the type is known', () => {
    expect(turnFor(entry(1, { said: ['one', ' two '] }))).toEqual({ text: 'one two', today: '2026-12-20', asking: null });
    const t = turnFor(entry(1, { customer: { id: 'c1', label: 'Summit', city: 'Kent' }, typeName: 'Quick Note' }));
    expect(t.asking).toBe('story');
    expect(t.draft).toMatchObject({ customerQuery: 'Summit', visitType: 'Quick Note' });
    expect(turnFor(entry(1, { customer: { id: 'c1', label: 'Summit', city: '' } })).draft!.customerQuery).toBe('Summit');
  });
});

describe('what is stored on this phone', () => {
  it('reads only this person\'s good entries, dropping broken ones one by one', () => {
    const raw = JSON.stringify([
      entry(1), entry(1), { ...entry(2), userId: 'someone-else' }, { ...entry(3), id: 'not-an-id' }, { ...entry(4), day: 'yesterday' },
      { ...entry(5), said: 'text' }, { ...entry(6), state: 'odd' }, null, 7, { ...entry(8), customer: { id: 'c', label: 'L' }, draft: DRAFT, attempts: 'x' }
    ]);
    const list = parseOutbox(raw, 'u1');
    expect(list.map((e) => e.id)).toEqual([id(1), id(8)]);
    expect(list[1]).toMatchObject({ customer: { id: 'c', label: 'L', city: '' }, attempts: 0 });
    expect(parseOutbox('not json', 'u1')).toEqual([]);
    expect(parseOutbox('{"a":1}', 'u1')).toEqual([]);
    expect(parseOutbox(null, 'u1')).toEqual([]);
    expect(validEntry({ ...entry(1), createdAt: 'x' }, 'u1')).toBeNull();
  });
  it('writes per person, clears the key when empty, and survives storage that throws', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    expect(writeOutbox('u1', [entry(1)], storage)).toBe(true);
    expect(readOutbox('u1', storage).map((e) => e.id)).toEqual([id(1)]);
    expect(readOutbox('u2', storage)).toEqual([]);
    writeOutbox('u1', [], storage);
    expect(store.has(outboxKey('u1'))).toBe(false);
    const broken = { getItem: vi.fn(() => { throw new Error('blocked'); }), setItem: vi.fn(() => { throw new Error('full'); }), removeItem: vi.fn() };
    expect(readOutbox('u1', broken)).toEqual([]);
    expect(writeOutbox('u1', [entry(1)], broken)).toBe(false);
    expect(readOutbox(null, storage)).toEqual([]);
    expect(writeOutbox(null, [], storage)).toBe(false);
    expect(readOutbox('u1', null)).toEqual([]);
  });
});
