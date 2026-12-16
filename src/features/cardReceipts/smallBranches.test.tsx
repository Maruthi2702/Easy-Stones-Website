// @vitest-environment jsdom
// The last corners of the small helpers: the strip's words with no payments or no left-out lines, a tie-out that fails
// with no message, filters kept for nobody or in a browser that won't store them, and a spreadsheet with nothing in it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import * as XLSXReal from 'xlsx';
import { stripWords } from './tieOutView';
import type { TieOut } from '../../utils/statementTieOut';

const loadTieOut = vi.hoisted(() => vi.fn());
vi.mock('./statements/statementsApi', async (orig) => ({ ...(await orig<typeof import('./statements/statementsApi')>()), loadTieOut }));
const written = vi.hoisted(() => ({ wb: null as unknown }));
vi.mock('xlsx', async (orig) => ({ ...(await orig<typeof import('xlsx')>()), writeFile: (wb: unknown) => { written.wb = wb; } }));
const { useTieOut } = await import('./useTieOut');
const { useSavedFilters } = await import('./useSavedFilters');
const { writeExcel } = await import('./exportFiles');

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
const tally = (count: number, cents: number) => ({ count, cents });
const base: TieOut = { lines: 10, statement: tally(10, 1000), inList: tally(10, 1000), leftOut: tally(0, 0), reasons: [], leftOutLines: [], payments: tally(0, 0), ties: true } as never;
const scope = { issuer: 'amex', month: '2026-11' } as const;

describe('the strip with no card payments', () => {
  it('leaves payments out of the sum and out of the slim line, and names one payment in the singular', () => {
    expect(stripWords(base, scope).foot).toBe('10 = 10 lines in the statement’s file.');
    expect(stripWords({ ...base, ties: false, leftOut: tally(2, 200) }, scope).foot).toBe('10 + 2 left out = 10 in the statement’s file.');
    expect(stripWords(base, scope, 3).foot).toMatch(/every one with an expense\.$/);
    const one = stripWords({ ...base, payments: tally(1, -500) }, scope, 3).foot;
    expect(one).toMatch(/The 1 card payment is not in the P&L\.$/);
    expect(stripWords({ ...base, period: { from: '2026-13-01', to: '2026-13-02' } }, scope).sub).toBe(' 1 –  2 · 10 lines');
  });
});

describe('useTieOut', () => {
  it('says it could not work the statement out when the failure has no words', async () => {
    loadTieOut.mockRejectedValueOnce(new Error(''));
    const { result } = renderHook(() => useTieOut(scope as never, 1));
    await waitFor(() => expect(result.current.error).toMatch(/Couldn’t work out/));
  });
  it('ignores an answer or a failure that arrives after the screen has moved on', async () => {
    let resolve!: (v: unknown) => void;
    let reject!: (e: Error) => void;
    loadTieOut.mockReturnValueOnce(new Promise((r) => { resolve = r; })).mockReturnValueOnce(new Promise((_r, j) => { reject = j; }));
    const first = renderHook(() => useTieOut(scope as never, 1));
    first.unmount();
    await act(async () => { resolve(base); });
    const second = renderHook(() => useTieOut(scope as never, 2));
    second.unmount();
    await act(async () => { reject(new Error('late')); });
    expect(second.result.current.error).toBe('');
  });
  it('keeps the answer of the statement on screen and reads nothing for none', async () => {
    loadTieOut.mockResolvedValueOnce(base);
    const { result, rerender } = renderHook(({ s }) => useTieOut(s as never, 1), { initialProps: { s: scope as unknown } });
    await waitFor(() => expect(result.current.tie).toBe(base));
    rerender({ s: null });
    expect(result.current.tie).toBeNull();
  });
});

describe('useSavedFilters', () => {
  it('keeps nothing for nobody, survives a browser that will not read or write, and re-reads when the person changes', async () => {
    const none = renderHook(() => useSavedFilters(''));
    expect(none.result.current.filters.status).toBeDefined();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private'); });
    const { result, rerender } = renderHook(({ id }) => useSavedFilters(id), { initialProps: { id: 'u1' } });
    act(() => result.current.setWaitFilter('mine' as never));
    rerender({ id: 'u2' });
    expect(result.current.filters).toBeTruthy();
  });
});

describe('writeExcel with almost nothing', () => {
  it('writes a sheet for no receipts, and for a receipt with no extra files', async () => {
    await writeExcel([], [], 'empty.xlsx');
    expect((written.wb as XLSXReal.WorkBook).SheetNames).toEqual(['Card receipts']);
    const bare = { id: 'e1', holderName: 'A', cardLabel: 'C', location: 'S', issuer: 'amex', date: '2026-11-03', merchant: 'Shell', cents: 100, category: '', subcategory: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false, receiptUrl: '', lostReason: '', status: 'approved', approval: null, voided: null };
    await writeExcel([bare as never], [], 'bare.xlsx');
    vi.spyOn(XLSXReal.utils, 'json_to_sheet').mockReturnValueOnce({} as never);
    await writeExcel([], [], 'noref.xlsx');
    expect((written.wb as XLSXReal.WorkBook).SheetNames).toEqual(['Card receipts']);
  });
});
