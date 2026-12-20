// @vitest-environment jsdom
// The outbox hook: sends one entry at a time, fills the card (never saves), keeps a failed server answer's words in Notes, waits after
// no signal, tries again when the phone is online, and never mixes two people's entries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const postTurn = vi.fn();
vi.mock('./assistantApi', () => ({ postTurn: (...a: unknown[]) => postTurn(...a) }));
const { useEasyOutbox } = await import('./useEasyOutbox');
const { readOutbox, writeOutbox } = await import('./easyOutbox');

const id = (n: number) => n.toString(16).padStart(24, '0');
const entry = (n: number, over = {}) => ({
  id: id(n), userId: 'u1', createdAt: n, day: '2026-12-20', said: ['we dropped samples'], customer: { id: 'c1', label: 'Summit', city: 'Kent' },
  typeName: 'Quick Note', draft: null, reading: null, state: 'waiting' as const, attempts: 0, nextTryAt: 0, leaseUntil: 0, ...over
});
const DRAFT = { customerQuery: 'Summit', cityHint: '', visitType: 'Other', visitDate: '', notes: 'Dropped samples', outcome: '', followUp: '', followUpDate: '' };

beforeEach(() => { postTurn.mockReset(); window.localStorage.clear(); });
afterEach(() => cleanup());

describe('useEasyOutbox', () => {
  it('fills each waiting card in turn on mount, keeping the type the rep picked', async () => {
    writeOutbox('u1', [entry(1), entry(2)]);
    postTurn.mockResolvedValue({ ok: true, draft: DRAFT });
    const { result } = renderHook(() => useEasyOutbox('u1'));
    await waitFor(() => expect(result.current.ready).toHaveLength(2));
    expect(postTurn).toHaveBeenCalledTimes(2);
    expect(postTurn.mock.calls[0][0]).toMatchObject({ text: 'we dropped samples', asking: 'story' });
    expect(readOutbox('u1')[0].draft).toMatchObject({ visitType: 'Quick Note', notes: 'Dropped samples' });
  });
  it('keeps the words in Notes when the server can\'t sort them, and waits after no signal', async () => {
    writeOutbox('u1', [entry(1), entry(2)]);
    postTurn.mockResolvedValueOnce({ ok: false, reason: 'refused', message: 'x' }).mockResolvedValueOnce({ ok: false, reason: 'network', message: 'x' });
    const { result } = renderHook(() => useEasyOutbox('u1'));
    await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.ready).toHaveLength(1));
    expect(readOutbox('u1')[0].draft!.notes).toBe('we dropped samples');
    const waiting = readOutbox('u1')[1];
    expect(waiting).toMatchObject({ state: 'waiting', attempts: 1 });
    expect(waiting.nextTryAt).toBeGreaterThan(Date.now());
    // The phone says it is online: tried again at once, despite the wait.
    postTurn.mockResolvedValue({ ok: true, draft: DRAFT });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.ready).toHaveLength(2));
  });
  it('keeps a new entry and removes a saved one; nothing for nobody signed in', async () => {
    postTurn.mockResolvedValue({ ok: false, reason: 'network', message: 'x' });
    const { result } = renderHook(() => useEasyOutbox('u1'));
    let ok = false;
    act(() => { ok = result.current.keep(entry(5)); });
    expect(ok).toBe(true);
    expect(readOutbox('u1').map((e) => e.id)).toEqual([id(5)]);
    act(() => result.current.remove(id(5)));
    await waitFor(() => expect(readOutbox('u1')).toHaveLength(0));
    const nobody = renderHook(() => useEasyOutbox(null));
    expect(nobody.result.current.entries).toEqual([]);
    expect(postTurn).toHaveBeenCalledTimes(1);
  });
  it('never sends another person\'s entries', async () => {
    writeOutbox('u2', [{ ...entry(1), userId: 'u2' }]);
    renderHook(() => useEasyOutbox('u1'));
    await act(async () => { await Promise.resolve(); });
    expect(postTurn).not.toHaveBeenCalled();
  });
});

describe('two screens with the outbox open', () => {
  it('each shows what is stored, whichever one sent it', async () => {
    writeOutbox('u1', [entry(1, { nextTryAt: Date.now() + 3_600_000 })]);
    let release: (v: unknown) => void = () => {};
    postTurn.mockImplementation(() => new Promise((r) => { release = r; }));
    const a = renderHook(() => useEasyOutbox('u1'));
    const b = renderHook(() => useEasyOutbox('u1'));
    await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(1));
    await act(async () => { release({ ok: true, draft: DRAFT }); });
    await act(async () => { await b.result.current.syncAll(true); });
    await waitFor(() => expect(a.result.current.ready).toHaveLength(1));
    expect(b.result.current.ready).toHaveLength(1);
    expect(postTurn).toHaveBeenCalledTimes(1);
  });
});

describe('the edges', () => {
  it('refuses a new entry when the outbox is full', () => {
    writeOutbox('u1', Array.from({ length: 20 }, (_, i) => entry(i + 1, { state: 'ready' as const, draft: DRAFT })));
    const { result } = renderHook(() => useEasyOutbox('u1'));
    let ok = true;
    act(() => { ok = result.current.keep(entry(99)); });
    expect(ok).toBe(false);
    expect(readOutbox('u1')).toHaveLength(20);
  });
  it('keeps what was understood, with the words, when a card without a type can\'t be sorted', async () => {
    writeOutbox('u1', [entry(1, { typeName: '', customer: null, draft: { ...DRAFT, visitType: 'Old', notes: '' } })]);
    postTurn.mockResolvedValue({ ok: false, reason: 'failed', message: 'x' });
    const { result } = renderHook(() => useEasyOutbox('u1'));
    await waitFor(() => expect(result.current.ready).toHaveLength(1));
    expect(readOutbox('u1')[0].draft).toMatchObject({ visitType: 'Old', notes: 'we dropped samples' });
    expect(postTurn.mock.calls[0][0].asking).toBeNull();
  });
  it('tries every minute while the page shows, never while it is hidden, and only one send at a time', async () => {
    vi.useFakeTimers();
    try {
      writeOutbox('u1', [entry(1, { nextTryAt: Date.now() + 30_000 })]);
      postTurn.mockResolvedValue({ ok: true, draft: DRAFT });
      const { result } = renderHook(() => useEasyOutbox('u1'));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      // The mount try sends it (Easy opened = a reason to try); a second, concurrent call finds the sender busy.
      expect(postTurn).toHaveBeenCalledTimes(1);
      writeOutbox('u1', [entry(2, { nextTryAt: Date.now() + 30_000 })]);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(postTurn).toHaveBeenCalledTimes(1);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(postTurn).toHaveBeenCalledTimes(2);
      void result;
    } finally {
      vi.useRealTimers();
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    }
  });
});

describe('one send at a time on one screen', () => {
  it('a second sync while one is sending does nothing, and an answer for a card with no type keeps the server\'s type', async () => {
    writeOutbox('u1', [entry(1, { typeName: '', customer: null, nextTryAt: Date.now() + 3_600_000 })]);
    let release: (v: unknown) => void = () => {};
    postTurn.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = renderHook(() => useEasyOutbox('u1'));
    await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.syncAll(true); });
    expect(postTurn).toHaveBeenCalledTimes(1);
    await act(async () => { release({ ok: true, draft: DRAFT }); });
    await waitFor(() => expect(result.current.ready).toHaveLength(1));
    expect(readOutbox('u1')[0].draft!.visitType).toBe('Other');
  });
});
