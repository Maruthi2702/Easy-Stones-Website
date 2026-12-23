// @vitest-environment jsdom
// Opening the page: the month's list goes first and everything else after it, one call at a time (a Lambda that can't answer
// two calls at once starts a new instance for the second, ~4 s each).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';

const order: string[] = [];
let inFlight = 0;
let mostAtOnce = 0;
const answer = <T,>(name: string, value: T) => async () => {
  order.push(`${name}:start`);
  inFlight += 1; mostAtOnce = Math.max(mostAtOnce, inFlight);
  await new Promise((r) => setTimeout(r, 15));
  inFlight -= 1;
  order.push(`${name}:end`);
  return value;
};

vi.mock('./cardReceiptsApi', async (importOriginal) => {
  const real = await importOriginal<typeof import('./cardReceiptsApi')>();
  return {
    ...real,
    loadBootstrap: () => Promise.reject(new Error('no such route')),
    loadMe: answer('me', { user: { id: 'u1', name: 'A', location: '' }, card: null, categories: [], role: 'admin', today: '2026-12-10' }),
    listExpenses: (scope: string) => answer(`list-${scope}`, { expenses: [] })(),
    listCardholders: answer('cardholders', { holders: [{ id: 'u1', name: 'A', active: true }] }),
    getAddForHolders: answer('add-for-holders', { holders: [{ id: 'u2', name: 'B', cards: [] }] })
  };
});

const { useCardReceipts } = await import('./useCardReceipts');
afterEach(() => { cleanup(); order.length = 0; inFlight = 0; mostAtOnce = 0; });

const user = { id: 'u1', permissions: ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'add_receipts_for_others'] };

describe('useCardReceipts on open', () => {
  it('reads the month first, then Waiting, To do, Cardholders and Add-for-holders one after another', async () => {
    const { result } = renderHook(() => useCardReceipts(user as never));
    await waitFor(() => expect(result.current.addHolders.length).toBe(1), { timeout: 4000 });
    const starts = order.filter((x) => x.endsWith(':start')).map((x) => x.replace(':start', ''));
    expect(starts[0]).toBe('me');
    expect(starts[1]).toBe('list-all');
    // the list is back before anything else is asked for
    expect(order.indexOf('list-all:end')).toBeLessThan(order.indexOf('list-waiting:start'));
    expect(starts.slice(2)).toEqual(['list-waiting', 'list-todo', 'cardholders', 'add-for-holders']);
    // never two at once
    expect(mostAtOnce).toBe(1);
    expect(result.current.holders.length).toBe(1);
  });

  it('asks for who a receipt can be added for only when the login may add for others', async () => {
    const { result } = renderHook(() => useCardReceipts({ id: 'u1', permissions: ['use_card_receipts'] } as never));
    await waitFor(() => expect(result.current.loading).toBe(false), { timeout: 4000 });
    await new Promise((r) => setTimeout(r, 120));
    expect(order.some((x) => x.startsWith('add-for-holders'))).toBe(false);
    expect(order.some((x) => x.startsWith('cardholders'))).toBe(false);
  });
});
