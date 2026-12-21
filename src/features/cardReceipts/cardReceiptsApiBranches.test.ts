// The Credit Card Receipts client: how each call words its address, what an error carries, and the upload's optional parts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../../api/authFetch', () => ({ authFetch: fetchMock }));
vi.mock('../../api/stagedUpload', () => ({ dataUrlBody: vi.fn(async (data: string, _k: string, extra: object) => JSON.stringify({ data, ...extra })) }));
import * as api from './cardReceiptsApi';

const ok = (body: unknown = {}) => ({ ok: true, status: 200, json: async () => body });
const bad = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });
const last = () => { const [url, init] = fetchMock.mock.calls.at(-1)!; return { url: String(url), init: init as RequestInit }; };

beforeEach(() => { fetchMock.mockReset(); fetchMock.mockResolvedValue(ok()); });
afterEach(() => { vi.restoreAllMocks(); });

describe('cardReceiptsApi', () => {
  it('turns a lost connection into a plain sentence with status 0', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(api.loadMe()).rejects.toMatchObject({ message: expect.stringMatching(/reach the server/), status: 0 });
  });

  it('carries the server’s words, problems and repeat; falls back to its error, then to the status', async () => {
    fetchMock.mockResolvedValueOnce(bad(400, { message: 'Nope', problems: { total: 'Too big' }, repeat: { id: 'x' } }));
    await expect(api.loadMe()).rejects.toMatchObject({ message: 'Nope', status: 400, problems: { total: 'Too big' }, repeat: { id: 'x' }, changed: false });
    fetchMock.mockResolvedValueOnce(bad(403, { error: 'Forbidden' }));
    await expect(api.loadMe()).rejects.toMatchObject({ message: 'Forbidden', problems: {}, repeat: null });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => { throw new Error('html'); } });
    await expect(api.loadMe()).rejects.toMatchObject({ message: 'Something went wrong (502).' });
  });

  it('says the receipt changed only for a 409 that says so', async () => {
    fetchMock.mockResolvedValueOnce(bad(409, { changed: true, message: 'x' }));
    const err = await api.approveExpense('e1', 'ok', 'seen').catch((e) => e);
    expect(err.message).toBe(api.CHANGED_MESSAGE);
    expect(api.isChanged(err)).toBe(true);
    fetchMock.mockResolvedValueOnce(bad(409, { message: 'Taken' }));
    const other = await api.approveExpense('e1', 'ok').catch((e) => e);
    expect(other.message).toBe('Taken');
    expect(api.isChanged(other)).toBe(false);
    expect(api.isChanged(null)).toBe(false);
    expect(api.isChanged(new Error('x'))).toBe(false);
  });

  it('lists a month, a range, a statement, and the every-month queues', async () => {
    await api.listExpenses('mine', '2026-11');
    expect(last().url).toContain('?scope=mine&month=2026-11');
    await api.listExpenses('all', '2026-11', { from: '2026-11-01', to: '2026-11-15' });
    expect(last().url).toContain('from=2026-11-01&to=2026-11-15');
    expect(last().url).not.toContain('month=');
    await api.listExpenses('all', '2026-11', null, { month: '2026-11', issuer: 'amex' } as never);
    expect(last().url).toContain('statementMonth=2026-11&bank=amex');
    await api.listExpenses('waiting', '2026-11', null, { month: '2026-11', issuer: 'encore' } as never);
    expect(last().url).toContain('scope=waiting');
    expect(last().url).toContain('bank=encore');
    await api.listExpenses('todo', '2026-11', null, { month: '2026-11', issuer: 'amex' } as never);
    expect(last().url).toContain('scope=todo');
    expect(last().url).not.toContain('statementMonth');
    await api.listExpenses('waiting', '2026-11');
    expect(last().url).toMatch(/scope=waiting$/);
  });

  it('exports every month for one bank or both', async () => {
    await api.listAllExpenses('amex');
    expect(last().url).toContain('/expenses/export?bank=amex');
    await api.listAllExpenses('');
    expect(last().url).toMatch(/\/expenses\/export\??$/);
  });

  it('uploads with and without the fingerprint and the receipt being replaced', async () => {
    await api.uploadReceipt('data:image/png;base64,AA');
    expect(JSON.parse(String(last().init.body))).toEqual({ data: 'data:image/png;base64,AA' });
    await api.uploadReceipt('data:x', { hash: 'abc', except: 'e9' });
    expect(JSON.parse(String(last().init.body))).toEqual({ data: 'data:x', hash: 'abc', except: 'e9' });
  });

  it('reads one file or several as one payment', async () => {
    await api.scanReceipt('https://f/a.jpg');
    expect(JSON.parse(String(last().init.body))).toEqual({ url: 'https://f/a.jpg' });
    await api.scanReceipt(['a', 'b']);
    expect(JSON.parse(String(last().init.body))).toEqual({ urls: ['a', 'b'] });
    await api.scanReceipt({ data: 'data:image/jpeg;base64,YWJj' });
    expect(JSON.parse(String(last().init.body))).toEqual({ data: 'data:image/jpeg;base64,YWJj' });
  });

  it('wakes the reader at most every few minutes, and never throws (2026-12-21)', async () => {
    api.resetWarmReader();
    api.warmReader(1_000_000);
    expect(last().url).toMatch(/\/api\/card-receipts\/scan\/warm$/);
    expect(last().init.method).toBe('GET');
    api.warmReader(1_000_000 + 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    api.warmReader(1_000_000 + 5 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await new Promise((r) => setTimeout(r, 0)); // the failure is swallowed
    api.resetWarmReader();
  });

  it('deletes a category with or without somewhere to move its receipts', async () => {
    await api.deleteCategory('c1');
    expect(JSON.parse(String(last().init.body))).toEqual({});
    await api.deleteCategory('c1', 'c2');
    expect(JSON.parse(String(last().init.body))).toEqual({ replaceWith: 'c2' });
  });
  it('exports a month, a range or a statement, for one bank or both', async () => {
    await api.listPeriodForExport('2026-11', '');
    expect(last().url).toMatch(/export\?month=2026-11$/);
    await api.listPeriodForExport('2026-11', 'encore');
    expect(last().url).toContain('month=2026-11&bank=encore');
    await api.listPeriodForExport('2026-11', 'amex', { from: '2026-11-01', to: '2026-11-09' });
    expect(last().url).toContain('from=2026-11-01&to=2026-11-09&bank=amex');
    await api.listPeriodForExport('2026-11', '', null, { month: '2026-10', issuer: 'amex' } as never);
    expect(last().url).toContain('statementMonth=2026-10&bank=amex');
  });

  it('sends back with a quick reason or without one', async () => {
    await api.sendBackExpense('e1', 'why', 'seen');
    expect(JSON.parse(String(last().init.body))).toEqual({ comment: 'why', reason: '', expectedUpdatedAt: 'seen' });
    await api.sendBackExpense('e1', '', undefined, 'category');
    expect(JSON.parse(String(last().init.body))).toMatchObject({ reason: 'category' });
  });
});
