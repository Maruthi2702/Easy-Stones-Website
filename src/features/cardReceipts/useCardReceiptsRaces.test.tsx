// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { Expense } from '../../features/cardReceipts/types.ts';

const state = vi.hoisted(() => ({
  waiting: new Map<string, (value: { expenses: Expense[] }) => void>(),
  listExpenses: vi.fn(),
  addExpense: vi.fn()
}));
vi.mock('../../features/cardReceipts/cardReceiptsApi.ts', async original => ({
  ...(await original<typeof import('../../features/cardReceipts/cardReceiptsApi.ts')>()),
  loadBootstrap: async () => { throw new Error('no such route'); },
  loadMe: async () => ({ user: { id: 'u1', name: 'Holder', location: 'Seattle' }, cards: [], card: null, categories: [], role: 'accounting', today: '2026-12-12' }),
  listExpenses: state.listExpenses,
  addExpense: state.addExpense
}));
const { useCardReceipts } = await import('../../features/cardReceipts/useCardReceipts.ts');
const user = { id: 'u1', role: 'accounting', permissions: ['use_card_receipts', 'approve_card_receipts', 'check_amex_statements'] };
afterEach(() => { cleanup(); state.waiting.clear(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); });

it('a slow previous statement must not replace the current Waiting for me queue', async () => {
  state.listExpenses.mockImplementation((scope: string, _month: string, _range: unknown, statement: { issuer: string } | null) => {
    if (scope === 'waiting' && statement) return new Promise(resolve => { state.waiting.set(statement.issuer, resolve); });
    return Promise.resolve({ expenses: [] });
  });
  const { result } = renderHook(() => useCardReceipts(user));
  await waitFor(() => expect(state.listExpenses.mock.calls.some(c => c[0] === 'todo')).toBe(true));
  act(() => result.current.setStatement({ issuer: 'amex', month: '2026-11' }));
  await waitFor(() => expect(state.waiting.has('amex')).toBe(true));
  act(() => result.current.setStatement({ issuer: 'encore', month: '2026-11' }));
  await waitFor(() => expect(state.waiting.has('encore')).toBe(true));
  await act(async () => state.waiting.get('encore')!({ expenses: [{ id: 'encore-current' } as Expense] }));
  expect(result.current.waiting[0]?.id).toBe('encore-current');
  await act(async () => state.waiting.get('amex')!({ expenses: [{ id: 'amex-stale' } as Expense] }));
  expect(result.current.waiting[0]?.id, 'The selected statement is Encore, but the late Amex response currently replaces its queue').toBe('encore-current');
});

it('retrying a single receipt after a lost response must reuse its idempotency ID', async () => {
  state.listExpenses.mockResolvedValue({ expenses: [] });
  state.addExpense.mockRejectedValueOnce(new Error('Response lost after commit')).mockResolvedValueOnce({ expense: { id: 'saved', date: '2026-12-12', status: 'waiting', mine: true } });
  const { result } = renderHook(() => useCardReceipts(user));
  await waitFor(() => expect(result.current.loading).toBe(false));
  const body = { date: '2026-12-12', merchant: 'Shop', total: '10.00', category: 'fuel', lostReason: 'Printer failed' };
  await act(async () => { await expect(result.current.add(body)).rejects.toThrow('Response lost'); });
  await act(async () => { await result.current.add(body); });
  const ids = state.addExpense.mock.calls.map(c => c[0]);
  expect(ids).toHaveLength(2);
  expect(ids[1], 'Single-add currently creates a fresh ID on every retry; bulk add already keeps one per row').toBe(ids[0]);
});
