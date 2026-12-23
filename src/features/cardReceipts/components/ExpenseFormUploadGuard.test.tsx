// @vitest-environment jsdom
// Add receipt's photo upload on a weak signal (audit R-03 / R-04): it says when it is slow, can be cancelled, stops after the
// time limit, and a failed one keeps its photo for Try again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ExpenseForm from './ExpenseForm';
import { SLOW_AFTER_MS, UPLOAD_TIMEOUT_MS } from '../uploadGuard';

vi.mock('../../../utils/attachmentFiles', () => ({ compressImage: async () => 'data:image/jpeg;base64,xx', fileToBase64: async () => 'data:application/pdf;base64,xx' }));
vi.mock('../../../api/customerOptions', () => ({ useCustomerOptions: () => ({ options: [], loading: false }) }));

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }] as never[];
const photo = () => new File(['a'], 'a.jpg', { type: 'image/jpeg' });
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const input = () => document.querySelector('input[type=file]') as HTMLInputElement;
const pick = async () => { await act(async () => { fireEvent.change(input(), { target: { files: [photo()] } }); }); await flush(); };
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent).join(' | ');

/** An upload that never answers until its signal aborts, like a request on a dead connection. */
const hanging = () => vi.fn((_d: string, o?: { signal?: AbortSignal }) => new Promise<{ url: string }>((_ok, bad) => {
  o?.signal?.addEventListener('abort', () => bad(new Error('Couldn’t reach the server. Check your connection and try again.')));
}));

const make = (upload: unknown) => ({ cardLabel: 'MARU92069', categories: CATEGORIES, today: '2026-10-20', meId: 'u1', upload, scan: vi.fn(async () => ({ scan: { isReceipt: false } })), onSave: vi.fn(), onClose: vi.fn() });

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); URL.createObjectURL = () => 'blob:x'; Element.prototype.scrollIntoView = () => undefined; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('a slow upload', () => {
  it('says it is slow, then stops at the time limit, keeps the photo and offers Try again', async () => {
    const upload = hanging();
    render(<ExpenseForm {...(make(upload) as any)} />);
    await pick();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(document.body.textContent).toContain('Sending your photo');
    await act(async () => { vi.advanceTimersByTime(SLOW_AFTER_MS + 100); });
    expect(document.body.textContent).toContain('Slow connection');
    await act(async () => { vi.advanceTimersByTime(UPLOAD_TIMEOUT_MS); });
    await flush();
    expect(alerts()).toMatch(/took too long/);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    // Try again uploads the same photo, without choosing it again.
    upload.mockImplementationOnce(async () => ({ url: '/api/card-receipts/files/img_1700000000001_aaaaaaaaaaaaaaaaaaaaaaa1.jpg' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    await flush();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1]![1]!.signal).not.toBe(upload.mock.calls[0]![1]!.signal);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('Cancel stops it quietly: no error, nothing kept to retry', async () => {
    const upload = hanging();
    render(<ExpenseForm {...(make(upload) as any)} />);
    await pick();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    await flush();
    expect(upload.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    expect(alerts()).toBe('');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('a failure with the server’s words shows them and keeps the photo for Try again', async () => {
    const upload = vi.fn(async () => { throw new Error('Storage is full'); });
    render(<ExpenseForm {...(make(upload) as any)} />);
    await pick();
    expect(alerts()).toContain('Storage is full');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('closing the form stops an upload still going', async () => {
    const upload = hanging();
    const view = render(<ExpenseForm {...(make(upload) as any)} />);
    await pick();
    view.unmount();
    expect(upload.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  });
});
