// @vitest-environment jsdom
// Opening the page in one call (speed plan phase 1): the hook takes the login, the period's list, Waiting for me, To do and the
// people lists from ONE answer and reads nothing else; a part that failed says so alone; and an older server (no such route,
// or an answer that isn't one) sends it back to the separate reads. The API is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ loadBootstrap: vi.fn(), loadMe: vi.fn(), listExpenses: vi.fn(), listCardholders: vi.fn(), getAddForHolders: vi.fn() }));
vi.mock('./cardReceiptsApi', async (orig) => ({ ...(await orig<typeof import('./cardReceiptsApi')>()), ...api }));
const { useCardReceipts } = await import('./useCardReceipts');

const ME = { user: { id: 'u1', name: 'Holder', location: 'Seattle' }, cards: [], card: null, categories: [], role: 'accounting', today: '2026-12-12' };
const exp = (id: string, o: Record<string, unknown> = {}) => ({ id, date: '2026-12-05', status: 'waiting', mine: true, voided: null, updatedAt: 'v1', ...o });
const FULL = { id: 'u1', role: 'accounting', permissions: ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'add_receipts_for_others'] };
const ok = <T,>(data: T) => ({ ok: true as const, data });
const BOOT = () => ({
  me: ME, list: ok({ expenses: [exp('m1')] }), waiting: ok({ expenses: [exp('w1')] }), todo: ok({ expenses: [exp('t1')] }),
  cardholders: ok({ holders: [{ id: 'u2', name: 'Pat', active: true }] }), addForHolders: ok({ holders: [{ id: 'u2', name: 'Pat', cards: [] }] })
});

beforeEach(() => {
  api.loadBootstrap.mockResolvedValue(BOOT());
  api.loadMe.mockResolvedValue(ME);
  api.listExpenses.mockResolvedValue({ expenses: [] });
  api.listCardholders.mockResolvedValue({ holders: [] });
  api.getAddForHolders.mockResolvedValue({ holders: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

describe('opening in one call', () => {
  it('fills the page from the one answer and makes no other read', async () => {
    const { result } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await settle();
    expect(api.loadBootstrap).toHaveBeenCalledTimes(1);
    expect(result.current.me?.user.id).toBe('u1');
    expect(result.current.expenses.map((e) => e.id)).toEqual(['m1']);
    expect(result.current.waiting.map((e) => e.id)).toEqual(['w1']);
    expect(result.current.todo.map((e) => e.id)).toEqual(['t1']);
    expect(result.current.holders.map((h) => h.name)).toEqual(['Pat']);
    expect(result.current.addHolders.map((h) => h.name)).toEqual(['Pat']);
    expect(api.loadMe).not.toHaveBeenCalled();
    expect(api.listExpenses).not.toHaveBeenCalled();
    expect(api.listCardholders).not.toHaveBeenCalled();
    expect(api.getAddForHolders).not.toHaveBeenCalled();
  });

  it('asks for the period kept on this device, and the statement kept for this session', async () => {
    localStorage.setItem('ccr-period:u1', JSON.stringify({ month: '2026-10', range: null }));
    sessionStorage.setItem('ccr-statement:u1', JSON.stringify({ issuer: '', month: '2026-11' }));
    renderHook(() => useCardReceipts({ ...FULL, permissions: [...FULL.permissions, 'check_amex_statements'] }));
    await waitFor(() => expect(api.loadBootstrap).toHaveBeenCalled());
    expect(api.loadBootstrap.mock.calls[0]![0]).toMatchObject({ statementMonth: '2026-11' });
    localStorage.setItem('ccr-period:u1', JSON.stringify({ month: '2026-09', range: { from: '2026-09-01', to: '2026-09-20' } }));
    cleanup(); api.loadBootstrap.mockClear(); sessionStorage.clear();
    renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(api.loadBootstrap).toHaveBeenCalled());
    expect(api.loadBootstrap.mock.calls[0]![0]).toEqual({ from: '2026-09-01', to: '2026-09-20' });
  });

  it('reads the list again when the server’s own today puts the kept period somewhere else', async () => {
    // This phone's clock is in December 2026 and asks for December; the server's today is in February 2027, so the kept January stands.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T18:00:00Z'));
    try {
      localStorage.setItem('ccr-period:u1', JSON.stringify({ month: '2027-01', range: null }));
      api.loadBootstrap.mockResolvedValue({ ...BOOT(), me: { ...ME, today: '2027-02-01' }, list: ok({ expenses: [exp('dec')] }) });
      renderHook(() => useCardReceipts(FULL));
      await waitFor(() => expect(api.listExpenses).toHaveBeenCalledWith('all', '2027-01', null, null));
    } finally { vi.useRealTimers(); }
  });

  it('a list that failed says so, and Waiting for me and To do still arrive', async () => {
    api.loadBootstrap.mockResolvedValue({ ...BOOT(), list: { ok: false, status: 500, message: 'Could not load the expenses.' } });
    const { result } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('Could not load the expenses.');
    expect(result.current.waiting.map((e) => e.id)).toEqual(['w1']);
    expect(result.current.todo.map((e) => e.id)).toEqual(['t1']);
  });

  it('says a failed Waiting for me to an approver, and a failed To do to anyone', async () => {
    api.loadBootstrap.mockResolvedValue({ ...BOOT(), waiting: { ok: false, status: 500, message: 'x' }, todo: { ok: false, status: 500, message: 'y' } });
    const { result } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await settle();
    expect(result.current.waitingError).toBe('x');
    expect(result.current.todoError).toBe('y');
  });

  it('goes back to the separate reads when the route is missing or the answer is not one', async () => {
    for (const answer of [() => Promise.reject(new Error('404')), () => Promise.resolve({})]) {
      cleanup(); vi.clearAllMocks();
      api.loadMe.mockResolvedValue(ME);
      api.listExpenses.mockResolvedValue({ expenses: [exp('old')] });
      api.listCardholders.mockResolvedValue({ holders: [] });
      api.getAddForHolders.mockResolvedValue({ holders: [] });
      api.loadBootstrap.mockImplementation(answer);
      const { result } = renderHook(() => useCardReceipts(FULL));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(api.loadMe).toHaveBeenCalledTimes(1);
      expect(result.current.expenses.map((e) => e.id)).toEqual(['old']);
      await waitFor(() => expect(api.listCardholders).toHaveBeenCalled());
    }
  });

  it('a later change of period reads the list as it always did', async () => {
    const { result } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.listExpenses.mockResolvedValue({ expenses: [exp('nov')] });
    act(() => result.current.setMonth('2026-11'));
    await waitFor(() => expect(result.current.expenses.map((e) => e.id)).toEqual(['nov']));
    expect(api.listExpenses).toHaveBeenCalledWith('all', '2026-11', null, null);
  });

  it('with no login id yet it reads the login first, as before', async () => {
    const { result } = renderHook(() => useCardReceipts({ role: 'accounting', permissions: FULL.permissions }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api.loadBootstrap).not.toHaveBeenCalled();
    expect(api.loadMe).toHaveBeenCalledTimes(1);
  });
});
