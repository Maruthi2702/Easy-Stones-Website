// @vitest-environment jsdom
// The page's data hook: what it remembers (period, statement), who it reads for, the errors it says, a write that finds the receipt
// changed, and where a saved receipt lands in the lists. The API is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  loadMe: vi.fn(), loadBootstrap: vi.fn(), listExpenses: vi.fn(), listCardholders: vi.fn(), getAddForHolders: vi.fn(), addExpense: vi.fn(), editExpense: vi.fn(), mergeExpense: vi.fn(),
  matchReceiptToCharge: vi.fn(), approveExpense: vi.fn(), sendBackExpense: vi.fn(), askAboutExpense: vi.fn(), withdrawAsk: vi.fn(), answerAsk: vi.fn(), returnAsk: vi.fn(),
  reopenExpense: vi.fn(), fillExpenseDetails: vi.fn(), markNoReceipt: vi.fn(), unmarkNoReceipt: vi.fn(), voidExpense: vi.fn(), deleteExpense: vi.fn(), remindExpenses: vi.fn(),
  isChanged: (e: unknown) => Boolean((e as { changed?: boolean } | null)?.changed)
}));
vi.mock('./cardReceiptsApi', async (orig) => ({ ...(await orig<typeof import('./cardReceiptsApi')>()), ...api }));
const { useCardReceipts, REFRESH_GAP_MS } = await import('./useCardReceipts');

const ME = { user: { id: 'u1', name: 'Holder', location: 'Seattle' }, cards: [], card: null, categories: [], role: 'accounting', today: '2026-12-12' };
const exp = (id: string, o: Record<string, unknown> = {}) => ({ id, date: '2026-12-05', status: 'waiting', mine: true, voided: null, updatedAt: 'v1', ...o });
const USER = (...perms: string[]) => ({ id: 'u1', role: 'accounting', permissions: ['use_card_receipts', ...perms] });
const FULL = USER('view_all_card_receipts', 'approve_card_receipts', 'check_amex_statements', 'add_receipts_for_others');

beforeEach(() => {
  // These tests are about the separate reads (what the page does when the opening call isn't there); useCardReceipts.bootstrap.test.tsx covers the call.
  api.loadBootstrap.mockRejectedValue(new Error('no such route'));
  api.loadMe.mockResolvedValue(ME);
  api.listExpenses.mockResolvedValue({ expenses: [] });
  api.listCardholders.mockResolvedValue({ holders: [{ id: 'u2', name: 'Pat', active: true }] });
  api.getAddForHolders.mockResolvedValue({ holders: [{ id: 'u2', name: 'Pat', cards: [] }] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

const ready = async (user = FULL) => {
  const hook = renderHook(() => useCardReceipts(user));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await waitFor(() => expect(api.listExpenses.mock.calls.some((c) => c[0] === 'todo')).toBe(true));
  return hook;
};

describe('opening the page', () => {
  it('says why when it cannot start, and reads the cardholders and who it can add for once the list is in', async () => {
    api.loadMe.mockRejectedValueOnce(new Error('Not signed in'));
    const bad = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(bad.result.current.error).toBe('Not signed in'));
    cleanup();
    const { result } = await ready();
    await waitFor(() => expect(result.current.holders).toHaveLength(1));
    await waitFor(() => expect(result.current.addHolders).toHaveLength(1));
    expect(result.current.viewAll).toBe(true);
    expect(result.current.teamOnly).toBe(false);
    expect(result.current.approver).toBe(true);
  });

  it('a manager who views the branch reads as scope all, and a plain person reads their own and no cardholders', async () => {
    const { result } = await ready(USER('view_branch_card_receipts'));
    expect(api.listExpenses.mock.calls[0]![0]).toBe('all');
    expect(result.current.teamOnly).toBe(true);
    cleanup(); vi.clearAllMocks();
    api.listExpenses.mockResolvedValue({ expenses: [] });
    const plain = await ready(USER());
    expect(api.listExpenses.mock.calls[0]![0]).toBe('mine');
    expect(api.listCardholders).not.toHaveBeenCalled();
    expect(api.getAddForHolders).not.toHaveBeenCalled();
    expect(plain.result.current.approver).toBe(false);
  });

  it('skips the to-do read for someone who cannot use the page, and ignores a failing cardholder or add-for list', async () => {
    api.listCardholders.mockRejectedValue(new Error('x'));
    api.getAddForHolders.mockRejectedValue(new Error('x'));
    const { result } = renderHook(() => useCardReceipts({ id: 'u1', permissions: ['view_all_card_receipts', 'add_receipts_for_others'] }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await waitFor(() => expect(api.getAddForHolders).toHaveBeenCalled());
    expect(api.listExpenses.mock.calls.some((c) => c[0] === 'todo')).toBe(false);
    expect(result.current.holders).toEqual([]);
  });

  it('says what failed in the month, in Waiting for me and in To do', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => { throw new Error(`${scope} failed`); });
    const { result } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.error).toBe('all failed'));
    await waitFor(() => expect(result.current.waitingError).toBe('waiting failed'));
    await waitFor(() => expect(result.current.todoError).toBe('todo failed'));
    cleanup();
    api.listExpenses.mockImplementation(async (scope: string) => { if (scope === 'all') return { expenses: [] }; throw Object.assign(new Error(''), {}); });
    const again = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(again.result.current.waitingError).toMatch(/Couldn’t load the receipts waiting/));
    await waitFor(() => expect(again.result.current.todoError).toMatch(/still have to finish/));
  });

  it('a person who is not an approver is not told that Waiting for me failed', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => { if (scope === 'waiting') throw new Error('nope'); return { expenses: [] }; });
    const { result } = await ready(USER('view_all_card_receipts'));
    expect(result.current.waitingError).toBe('');
  });

  it('keeps a truncated list marked', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => (scope === 'all' ? { expenses: [], truncated: true } : { expenses: [] }));
    const { result } = await ready();
    expect(result.current.truncated).toBe(true);
  });
});

describe('what it remembers', () => {
  it('opens on the period kept for this person, remembers a new one, and a statement picked earlier in the session', async () => {
    localStorage.setItem('ccr-period:u1', JSON.stringify({ month: '2026-10', range: null }));
    sessionStorage.setItem('ccr-statement:u1', JSON.stringify({ issuer: 'encore', month: '2026-11' }));
    const { result } = await ready();
    expect(result.current.month).toBe('2026-10');
    // A pick saved with a bank before the Period calendar stopped asking for one is read as the month alone (both banks).
    expect(result.current.statement).toEqual({ issuer: '', month: '2026-11' });
    act(() => result.current.setStatement(null));
    act(() => result.current.setMonth('2026-09'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('ccr-period:u1')!).month).toBe('2026-09'));
    expect(sessionStorage.getItem('ccr-statement:u1')).toBeNull();
  });

  it('drops a remembered statement that is junk, and one for a person who may not use statements', async () => {
    sessionStorage.setItem('ccr-statement:u1', '{not json');
    const { result } = await ready();
    expect(result.current.statement).toBeNull();
    cleanup();
    sessionStorage.setItem('ccr-statement:u1', JSON.stringify({ issuer: 'amex', month: '2026-13' }));
    expect((await ready()).result.current.statement).toBeNull();
    cleanup();
    sessionStorage.setItem('ccr-statement:u1', JSON.stringify({ issuer: 'amex', month: '2026-11' }));
    const noCheck = await ready(USER('view_all_card_receipts'));
    expect(noCheck.result.current.statement).toBeNull();
    expect(noCheck.result.current.canStatements).toBe(false);
  });

  it('keeps going when the browser will not store anything', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    const { result } = await ready();
    act(() => result.current.setStatement({ issuer: 'amex', month: '2026-11' }));
    act(() => result.current.setStatement(null));
    expect(result.current.month).toBe('2026-11');
  });

  it('the three ways to choose a period leave one another', async () => {
    const { result } = await ready();
    act(() => result.current.setRange({ from: '2026-11-01', to: '2026-11-09' }));
    expect(result.current.range).toEqual({ from: '2026-11-01', to: '2026-11-09' });
    act(() => result.current.setStatement({ issuer: 'amex', month: '2026-10' }));
    expect(result.current.range).toBeNull();
    expect(result.current.month).toBe('2026-10');
    act(() => result.current.setRange({ from: '2026-11-01', to: '2026-11-09' }));
    expect(result.current.statement).toBeNull();
    act(() => result.current.setStatement({ issuer: 'amex', month: 'none' }));
    expect(result.current.month).toBe('2026-10');
    act(() => result.current.setRange(null));
    expect(result.current.statement).toEqual({ issuer: 'amex', month: 'none' });
    act(() => result.current.setMonth('2026-08'));
    expect(result.current.statement).toBeNull();
  });
});

describe('coming back to the page', () => {
  it('reads Waiting for me and To do again, no more than once in 30 seconds, and only while visible', async () => {
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    await ready();
    const count = () => api.listExpenses.mock.calls.filter((c) => c[0] === 'waiting').length;
    const before = count();
    now.mockReturnValue(1_000_000 + REFRESH_GAP_MS + 1);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    window.dispatchEvent(new Event('focus'));
    expect(count()).toBe(before);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(count()).toBe(before + 1));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(count()).toBe(before + 1);
  });
});

describe('where a saved receipt lands', () => {
  it('goes into the month it is dated in, newest first, and leaves when voided or dated elsewhere', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => (scope === 'all' ? { expenses: [exp('a', { date: '2026-12-03' })] } : { expenses: [] }));
    const { result } = await ready();
    act(() => result.current.setMonth('2026-12'));
    await waitFor(() => expect(result.current.expenses).toHaveLength(1));
    api.approveExpense.mockResolvedValue({ expense: exp('b', { date: '2026-12-09', mine: false }) });
    await act(async () => { await result.current.approve(exp('b') as never, 'ok'); });
    expect(result.current.expenses.map((e) => e.id)).toEqual(['b', 'a']);
    api.sendBackExpense.mockResolvedValue({ expense: exp('b', { date: '2026-11-09', status: 'sent_back' }) });
    await act(async () => { await result.current.sendBack(exp('b') as never, 'no', 'category'); });
    expect(result.current.expenses.map((e) => e.id)).toEqual(['a']);
  });

  it('someone else’s receipt joins only with View all, and a statement’s list only updates what is there', async () => {
    api.listExpenses.mockResolvedValue({ expenses: [] });
    const { result } = await ready(USER('view_branch_card_receipts', 'approve_card_receipts'));
    api.approveExpense.mockResolvedValue({ expense: exp('x', { mine: false, date: '2026-12-05' }) });
    act(() => result.current.setMonth('2026-12'));
    await act(async () => { await result.current.approve(exp('x') as never, ''); });
    expect(result.current.expenses).toEqual([]);
    cleanup();
    api.listExpenses.mockImplementation(async (scope: string) => (scope === 'all' ? { expenses: [exp('in')] } : { expenses: [] }));
    const stmt = await ready();
    act(() => stmt.result.current.setStatement({ issuer: 'amex', month: '2026-12' }));
    await waitFor(() => expect(stmt.result.current.expenses.map((e) => e.id)).toEqual(['in']));
    api.askAboutExpense.mockResolvedValue({ expense: exp('in', { status: 'waiting', note: 'new' }) });
    await act(async () => { await stmt.result.current.ask(exp('in') as never, 'u2', 'why?'); });
    expect(stmt.result.current.expenses).toHaveLength(1);
    api.withdrawAsk.mockResolvedValue({ expense: exp('new-one') });
    await act(async () => { await stmt.result.current.withdrawAsk(exp('in') as never); });
    expect(stmt.result.current.expenses.map((e) => e.id)).toEqual(['in']);
  });

  it('a custom range decides which list a receipt belongs in', async () => {
    const { result } = await ready();
    act(() => result.current.setRange({ from: '2026-12-01', to: '2026-12-10' }));
    api.answerAsk.mockResolvedValue({ expense: exp('r1', { date: '2026-12-02' }) });
    await act(async () => { await result.current.answer(exp('r1') as never, 'yes'); });
    expect(result.current.expenses.map((e) => e.id)).toContain('r1');
    api.returnAsk.mockResolvedValue({ expense: exp('r1', { date: '2026-12-20' }) });
    await act(async () => { await result.current.returnToAccounting(exp('r1') as never, 'back'); });
    expect(result.current.expenses.map((e) => e.id)).not.toContain('r1');
  });

  it('Waiting for me and To do follow the status: a receipt that needs me joins, one that no longer does leaves', async () => {
    const { result } = await ready();
    api.reopenExpense.mockResolvedValue({ expense: exp('t1', { status: 'draft', mine: true }) });
    await act(async () => { await result.current.reopen(exp('t1') as never, 'again'); });
    await waitFor(() => expect(result.current.todo.map((e) => e.id)).toContain('t1'));
    api.fillExpenseDetails.mockResolvedValue({ expense: exp('t1', { status: 'approved' }) });
    await act(async () => { await result.current.fillDetails(exp('t1') as never, {} as never); });
    expect(result.current.todo.map((e) => e.id)).not.toContain('t1');
    api.markNoReceipt.mockResolvedValue({ expense: exp('t2', { status: 'waiting', ask: { to: 'u1', toName: 'Holder', question: 'q', at: '', answeredAt: '' } }) });
    await act(async () => { await result.current.markNoReceipt(exp('t2') as never, {} as never); });
    api.unmarkNoReceipt.mockResolvedValue({ expense: exp('t2', { voided: { by: 'x' } }) });
    await act(async () => { await result.current.unmarkNoReceipt(exp('t2') as never); });
    expect(result.current.waiting.map((e) => e.id)).not.toContain('t2');
  });
});

describe('writes', () => {
  it('a receipt that changed reloads the lists and the error goes on to the screen, for every kind of write', async () => {
    const { result } = await ready();
    const changed = Object.assign(new Error('changed'), { changed: true });
    api.voidExpense.mockRejectedValue(changed);
    api.deleteExpense.mockRejectedValue(changed);
    const before = api.listExpenses.mock.calls.length;
    await act(async () => { await expect(result.current.voidOne(exp('a') as never, 'dup')).rejects.toThrow('changed'); });
    await act(async () => { await expect(result.current.deleteOne(exp('a') as never, 'dup')).rejects.toThrow('changed'); });
    await waitFor(() => expect(api.listExpenses.mock.calls.length).toBeGreaterThan(before));
    api.approveExpense.mockRejectedValue(new Error('plain'));
    await act(async () => { await expect(result.current.approve(exp('a') as never, '')).rejects.toThrow('plain'); });
    await act(async () => { await expect(result.current.deleteOne(exp('a') as never, 'x')).rejects.toThrow(); });
  });

  it('Add keeps one id for a retry of the same receipt and a new one for another, and a charge’s Missing row goes', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => (scope === 'todo' ? { expenses: [exp('missing-1', { status: 'missing' })] } : scope === 'all' ? { expenses: [exp('missing-1', { status: 'missing' })] } : { expenses: [] }));
    const { result } = await ready();
    act(() => result.current.setMonth('2026-12'));
    await waitFor(() => expect(result.current.todo).toHaveLength(1));
    api.addExpense.mockRejectedValueOnce(new Error('lost')).mockResolvedValue({ expense: exp('n1'), replacedMissing: 'missing-1' });
    await act(async () => { await expect(result.current.add({ merchant: 'A' } as never)).rejects.toThrow(); });
    await act(async () => { await result.current.add({ merchant: 'A', confirmRepeat: true } as never); });
    expect(api.addExpense.mock.calls[0]![0]).toBe(api.addExpense.mock.calls[1]![0]);
    expect(result.current.todo.map((e) => e.id)).not.toContain('missing-1');
    await act(async () => { await result.current.add({ merchant: 'B' } as never); });
    expect(api.addExpense.mock.calls[2]![0]).not.toBe(api.addExpense.mock.calls[1]![0]);
    api.addExpense.mockResolvedValueOnce({ expense: exp('n3') });
    await act(async () => { await result.current.add({ merchant: 'C' } as never); });
  });

  it('Add several tells whether it answered a charge, and an edit, merge or match drops the Missing row it replaced', async () => {
    const { result } = await ready();
    api.addExpense.mockResolvedValueOnce({ expense: exp('n1'), replacedMissing: 'm1' }).mockResolvedValueOnce({ expense: exp('n2') });
    let one: { matchedMissing: boolean } | undefined;
    await act(async () => { one = await result.current.addOne('id-1', {} as never); });
    expect(one!.matchedMissing).toBe(true);
    await act(async () => { one = await result.current.addOne('id-2', {} as never); });
    expect(one!.matchedMissing).toBe(false);
    api.editExpense.mockResolvedValue({ expense: exp('n1'), replacedMissing: 'm2' });
    await act(async () => { await result.current.edit('n1', {} as never, 'v1'); });
    api.mergeExpense.mockResolvedValue({ expense: exp('n1'), replacedMissing: undefined });
    await act(async () => { await result.current.mergeOne('n1', {} as never); });
    api.matchReceiptToCharge.mockResolvedValue({ expense: exp('n1'), replacedMissing: 'm3' });
    await act(async () => { await result.current.matchToCharge(exp('m3') as never, 'n1'); });
    expect(api.matchReceiptToCharge).toHaveBeenCalledWith('m3', 'n1');
  });

  it('a delete removes the receipt everywhere, and Send reminder reloads the lists', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => ({ expenses: scope === 'waiting' ? [exp('w1')] : [] }));
    const { result } = await ready();
    await waitFor(() => expect(result.current.waiting).toHaveLength(1));
    api.deleteExpense.mockResolvedValue({});
    await act(async () => { await result.current.deleteOne(exp('w1') as never, 'a reason'); });
    expect(result.current.waiting).toHaveLength(0);
    api.remindExpenses.mockResolvedValue({ sent: { people: 1, receipts: 1 } });
    const n = api.listExpenses.mock.calls.length;
    await act(async () => { await result.current.remind({ ids: ['w1'] } as never); });
    await waitFor(() => expect(api.listExpenses.mock.calls.length).toBeGreaterThan(n));
  });
});

describe('odd answers', () => {
  it('an answer that arrives after the page is gone changes nothing', async () => {
    let release!: (v: unknown) => void;
    api.loadMe.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const { unmount } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(typeof release).toBe('function'));
    unmount();
    await act(async () => { release(ME); });
    expect(api.listExpenses).not.toHaveBeenCalled();
  });

  it('a person the server did not name has nothing remembered, and a to-do answer with no list is an empty one', async () => {
    api.loadMe.mockResolvedValue({ ...ME, user: null });
    api.listExpenses.mockImplementation(async (scope: string) => (scope === 'todo' ? {} : { expenses: [] }));
    const { result } = await ready();
    expect(result.current.todo).toEqual([]);
    expect(localStorage.length).toBe(0);
  });

  it('leaving while the follow-up reads are going stops them', async () => {
    let release!: (v: unknown) => void;
    api.listExpenses.mockImplementation((scope: string) => (scope === 'waiting' ? new Promise((r) => { release = r; }) : Promise.resolve({ expenses: [] })));
    const { result, unmount } = renderHook(() => useCardReceipts(FULL));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await waitFor(() => expect(typeof release).toBe('function'));
    unmount();
    await act(async () => { release({ expenses: [] }); });
    expect(api.listCardholders).not.toHaveBeenCalled();
  });

  it('on a statement a waiting receipt that is not already there does not join, and one that is is updated in place', async () => {
    api.listExpenses.mockImplementation(async (scope: string, _m: string, _r: unknown, st: unknown) => ({ expenses: scope === 'waiting' && st ? [exp('w1', { note: 'old', canDecide: true })] : [] }));
    const { result } = await ready();
    act(() => result.current.setStatement({ issuer: 'amex', month: '2026-11' }));
    await waitFor(() => expect(result.current.waiting.map((e) => e.id)).toEqual(['w1']));
    const ask = { to: 'u1', toName: 'Holder', question: 'q', at: '', answeredAt: '' };
    api.askAboutExpense.mockResolvedValueOnce({ expense: exp('w2', { ask, canDecide: true }) }).mockResolvedValueOnce({ expense: exp('w1', { note: 'new', ask, canDecide: true }) });
    await act(async () => { await result.current.ask(exp('w2') as never, 'u1', 'q'); });
    expect(result.current.waiting.map((e) => e.id)).toEqual(['w1']);
    await act(async () => { await result.current.ask(exp('w1') as never, 'u1', 'q'); });
    expect((result.current.waiting[0] as unknown as { note: string }).note).toBe('new');
  });

  it('with no statement, a waiting receipt that is new joins the front, and one already there is replaced', async () => {
    api.listExpenses.mockImplementation(async (scope: string) => ({ expenses: scope === 'waiting' ? [exp('w1', { note: 'old', canDecide: true })] : [] }));
    const { result } = await ready();
    await waitFor(() => expect(result.current.waiting).toHaveLength(1));
    const ask = { to: 'u1', toName: 'Holder', question: 'q', at: '', answeredAt: '' };
    api.askAboutExpense.mockResolvedValueOnce({ expense: exp('w2', { ask, canDecide: true }) }).mockResolvedValueOnce({ expense: exp('w1', { note: 'new', ask, canDecide: true }) });
    await act(async () => { await result.current.ask(exp('w2') as never, 'u1', 'q'); });
    expect(result.current.waiting.map((e) => e.id)).toEqual(['w2', 'w1']);
    await act(async () => { await result.current.ask(exp('w1') as never, 'u1', 'q'); });
    expect(result.current.waiting.map((e) => e.id)).toEqual(['w2', 'w1']);
    expect((result.current.waiting[1] as unknown as { note: string }).note).toBe('new');
  });
});
