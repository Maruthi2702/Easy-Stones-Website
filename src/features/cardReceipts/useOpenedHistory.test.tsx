// @vitest-environment jsdom
// An open receipt reads its activity history (a list row has none, audit R-07) and shows it once it arrives.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { useOpenedHistory } from './useOpenedHistory';

const api = vi.hoisted(() => ({ getExpense: vi.fn() }));
vi.mock('./cardReceiptsApi', () => api);

const row = (over: Record<string, unknown> = {}) => ({ id: 'e1', updatedAt: 't1', history: [], historyOmitted: true, ...over }) as never;
const LINE = { at: '2026-12-01T10:00:00Z', by: 'Ann', action: 'added', changes: '' };

beforeEach(() => api.getExpense.mockReset().mockResolvedValue({ expense: { history: [LINE] } }));
afterEach(cleanup);

describe('useOpenedHistory', () => {
  it('fetches the history of a row that has none, and answers the same receipt with it', async () => {
    const { result } = renderHook(({ e }) => useOpenedHistory(e), { initialProps: { e: row() } });
    expect(result.current!.historyOmitted).toBe(true);
    await waitFor(() => expect(result.current!.historyOmitted).toBe(false));
    expect(result.current!.history).toEqual([LINE]);
    expect(api.getExpense).toHaveBeenCalledWith('e1');
  });
  it('fetches nothing for no receipt, or one that already has its history', () => {
    renderHook(() => useOpenedHistory(null));
    renderHook(() => useOpenedHistory(row({ historyOmitted: false, history: [LINE] })));
    expect(api.getExpense).not.toHaveBeenCalled();
  });
  it('reads again when the receipt changed under it, and never shows another receipt’s history', async () => {
    const { result, rerender } = renderHook(({ e }) => useOpenedHistory(e), { initialProps: { e: row() } });
    await waitFor(() => expect(result.current!.historyOmitted).toBe(false));
    api.getExpense.mockResolvedValue({ expense: { history: [LINE, { ...LINE, action: 'approved' }] } });
    rerender({ e: row({ id: 'e2', updatedAt: 't9' }) });
    expect(result.current!.id).toBe('e2');
    expect(result.current!.historyOmitted).toBe(true);
    await waitFor(() => expect(result.current!.history).toHaveLength(2));
  });
});
