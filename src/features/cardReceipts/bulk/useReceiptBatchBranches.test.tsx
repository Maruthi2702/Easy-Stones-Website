// @vitest-environment jsdom
// The batch hook's corners: an upload that fails, no reader at all, a file that isn't a receipt, a reader that is off or fails,
// a row that went missing, refusals with and without words, and Update saved without the means.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('../../../utils/attachmentFiles', () => ({ compressImage: async () => 'data:image/jpeg;base64,xx', fileToBase64: async () => 'data:application/pdf;base64,xx' }));
const { useReceiptBatch, blankRow } = await import('./useReceiptBatch');

const CATEGORIES = [{ _id: 'k2', name: 'fuel', label: 'Fuel', order: 1, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }] as never[];
const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
const pdf = (name: string) => new File([name], name, { type: 'application/pdf' });
const good = { scan: { isReceipt: true, date: '2026-10-03', merchant: 'Shell', totalCents: 1000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '' } };
const base = () => ({
  today: '2026-10-20', categories: CATEGORIES,
  upload: vi.fn(async () => ({ url: 'https://files/1.jpg' })),
  addOne: vi.fn(async () => ({ expense: { status: 'waiting' } as never, matchedMissing: false }))
});
const send = (r: { values: object }) => ({ ...r.values } as never);
afterEach(cleanup);

describe('useReceiptBatch corners', () => {
  it('a blank row starts on the day given', () => {
    expect(blankRow('2026-10-20')).toMatchObject({ date: '2026-10-20', merchant: '', recurring: false, moreReceipts: [] });
  });

  it('marks a file unreadable when it will not upload, with the reason or a plain one, and holds it back at Save all', async () => {
    const d = base();
    d.upload.mockRejectedValueOnce(new Error('Too big')).mockRejectedValueOnce(Object.assign(new Error(''), {}));
    const { result } = renderHook(() => useReceiptBatch(d));
    act(() => { result.current.addFiles([photo('a.jpg'), pdf('b.pdf')]); });
    await waitFor(() => expect(result.current.rows.every((r) => r.stage === 'unreadable')).toBe(true));
    expect(result.current.rows.map((r) => r.error).sort()).toEqual(['Could not upload this file.', 'Too big']);
    expect(result.current.blocked).toHaveLength(2);
    let held = 0;
    await act(async () => { held = await result.current.saveAll(send); });
    expect(held).toBe(2);
    expect(result.current.rows[0]!.error).toMatch(/didn’t upload/);
    expect(d.addOne).not.toHaveBeenCalled();
  });

  it('with no reader the row is ready and open at once', async () => {
    const d = base();
    const { result } = renderHook(() => useReceiptBatch(d));
    act(() => { result.current.addFiles([photo('a.jpg')]); });
    await waitFor(() => expect(result.current.rows[0]!.stage).toBe('ready'));
    expect(result.current.rows[0]).toMatchObject({ open: true, note: '' });
  });

  it('says so when the photo is not a receipt, when nothing could be read, and when reading fails or is off', async () => {
    const d = base();
    const scan = vi.fn()
      .mockResolvedValueOnce({ scan: { ...good.scan, isReceipt: false } })
      .mockResolvedValueOnce({ scan: { isReceipt: true, date: '', merchant: '', totalCents: null, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '' } })
      .mockRejectedValueOnce(Object.assign(new Error('off'), { status: 503 }))
      .mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useReceiptBatch({ ...d, scan }));
    act(() => { result.current.addFiles([photo('a.jpg'), photo('b.jpg'), photo('c.jpg'), photo('d.jpg')]); });
    await waitFor(() => expect(result.current.rows.every((r) => r.stage === 'ready')).toBe(true));
    const notes = result.current.rows.map((r) => r.note);
    expect(notes).toContain('This doesn’t look like a receipt. Check the photo.');
    expect(notes).toContain('');
    expect(notes.filter((n) => n === 'Couldn’t read the details. Type them in.')).toHaveLength(2);
    expect(result.current.rows.every((r) => r.open)).toBe(true);
  });

  it('keeps the row’s own words for a refusal, falls back to a plain one, and keeps field problems', async () => {
    const d = base();
    d.addOne
      .mockRejectedValueOnce(Object.assign(new Error('Card not yours'), { problems: { total: 'Too big' } }))
      .mockRejectedValueOnce(Object.assign(new Error(''), { problems: 'weird' }));
    const { result } = renderHook(() => useReceiptBatch({ ...d, scan: async () => good }));
    act(() => { result.current.addFiles([photo('a.jpg'), photo('b.jpg')]); });
    await waitFor(() => expect(result.current.rows.every((r) => r.stage === 'ready')).toBe(true));
    act(() => { result.current.rows.forEach((r) => result.current.setValues(r.key, { category: 'fuel' })); });
    await act(async () => { await result.current.saveAll(send); });
    expect(result.current.rows[0]).toMatchObject({ save: 'failed', error: 'Card not yours', problems: { total: 'Too big' } });
    expect(result.current.rows[1]).toMatchObject({ save: 'failed', error: 'Could not save this receipt.', problems: {} });
    // Typing again puts a failed row back to new.
    act(() => { result.current.setValues(result.current.rows[0]!.key, { note: 'x' }); });
    expect(result.current.rows[0]!.save).toBe('new');
  });

  it('Save anyway on a row that is gone does nothing, and a refusal there is shown', async () => {
    const d = base();
    const { result } = renderHook(() => useReceiptBatch({ ...d, scan: async () => good }));
    await act(async () => { await result.current.saveAnyway('nope', send); });
    expect(d.addOne).not.toHaveBeenCalled();
    act(() => { result.current.addFiles([photo('a.jpg'), photo('b.jpg')]); });
    await waitFor(() => expect(result.current.rows.every((r) => r.stage === 'ready')).toBe(true));
    d.addOne.mockRejectedValueOnce(new Error('No')).mockRejectedValueOnce(new Error(''));
    await act(async () => { await result.current.saveAnyway(result.current.rows[0]!.key, send); });
    await act(async () => { await result.current.saveAnyway(result.current.rows[1]!.key, send); });
    expect(result.current.rows.map((r) => r.error)).toEqual(['No', 'Could not save this receipt.']);
  });

  it('Update the saved one needs a repeat and a way to merge, and explains any other failure', async () => {
    const d = base();
    const repeat = { id: 'saved-1', merchant: 'SHELL', date: '2026-10-03', cents: 1000, status: 'waiting', canMerge: true, clearsApprovals: false };
    d.addOne.mockRejectedValue(Object.assign(new Error('repeat'), { repeat }));
    const mergeOne = vi.fn().mockRejectedValueOnce(new Error('')).mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 409 }));
    const { result } = renderHook(() => useReceiptBatch({ ...d, scan: async () => good, mergeOne }));
    act(() => { result.current.addFiles([photo('a.jpg')]); });
    await waitFor(() => expect(result.current.rows[0]!.stage).toBe('ready'));
    const key = result.current.rows[0]!.key;
    await act(async () => { await result.current.updateSaved(key, send); });
    expect(mergeOne).not.toHaveBeenCalled();
    act(() => { result.current.setValues(key, { category: 'fuel' }); });
    await act(async () => { await result.current.saveAll(send); });
    expect(result.current.rows[0]!.save).toBe('repeat');
    await act(async () => { await result.current.updateSaved(key, send); });
    expect(result.current.rows[0]).toMatchObject({ save: 'repeat', error: 'Could not update the saved receipt.', repeat: { canMerge: true } });
    await act(async () => { await result.current.updateSaved(key, send); });
    expect(result.current.rows[0]).toMatchObject({ error: 'gone', repeat: { canMerge: false } });
    await act(async () => { await result.current.updateSaved('nope', send); });
    expect(mergeOne).toHaveBeenCalledTimes(2);
  });

  it('without mergeOne Update saved does nothing and says so to the screen', () => {
    const { result } = renderHook(() => useReceiptBatch(base()));
    expect(result.current.canUpdateSaved).toBe(false);
  });

  it('removes a row but never a saved one, clears everything, and opens or closes a row', async () => {
    const d = base();
    const { result } = renderHook(() => useReceiptBatch({ ...d, scan: async () => good }));
    act(() => { result.current.addFiles([photo('a.jpg'), photo('b.jpg')]); });
    await waitFor(() => expect(result.current.rows.every((r) => r.stage === 'ready')).toBe(true));
    const [a, b] = result.current.rows;
    act(() => { result.current.setValues(a!.key, { category: 'fuel' }); });
    await act(async () => { await result.current.saveAll(send); });
    expect(result.current.rows[0]!.save).toBe('saved');
    act(() => { result.current.remove(a!.key); result.current.remove(b!.key); });
    expect(result.current.rows.map((r) => r.key)).toEqual([a!.key]);
    const open = result.current.rows[0]!.open;
    act(() => { result.current.toggle(a!.key); });
    expect(result.current.rows[0]!.open).toBe(!open);
    act(() => { result.current.clear(); });
    expect(result.current.rows).toHaveLength(0);
    expect(result.current.left).toBe('');
  });
});
