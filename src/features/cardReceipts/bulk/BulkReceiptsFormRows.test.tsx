// @vitest-environment jsdom
// Add several receipts, the window around the rows: choosing another cardholder (and their card), the drop box, and every field of
// an opened row — each one's edit reaches what is saved.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { UploadResult } from '../cardReceiptsApi';

vi.mock('../../../utils/attachmentFiles', () => ({ compressImage: async () => 'data:image/jpeg;base64,xx', fileToBase64: async () => 'data:application/pdf;base64,xx' }));
vi.mock('../../../api/customerOptions', () => ({
  useCustomerOptions: () => ({ options: [{ value: 'c1', label: 'Acme Stone', description: 'Kent', keywords: 'acme' }], loading: false })
}));
// The shared calendar has its own tests; a plain box stands in so the row's date handler can be driven.
vi.mock('../../../components/shared/calendar/Calendar', () => ({
  DatePicker: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => <input id={id} aria-label="Date" value={value} onChange={(e) => onChange(e.target.value)} />
}));
URL.createObjectURL = () => 'blob:thumb';
URL.revokeObjectURL = () => undefined;

const { default: BulkReceiptsForm } = await import('./BulkReceiptsForm');

const sub = (name: string, over = {}) => ({ name, label: name, active: true, isDefault: false, order: 0, fields: {}, ...over });
const CATEGORIES = [
  { _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] },
  { _id: 'k2', name: 'samples', label: 'Samples', order: 1, active: true, fields: { customer: true, note: true, recurring: true }, subcategories: [sub('slabs', { isDefault: true }), sub('tiles')] },
  { _id: 'k3', name: 'old', label: 'Old', order: 2, active: false, fields: {}, subcategories: [] }
] as never[];
const card = (id: string, label: string) => ({ _id: id, userId: 'u7', label, issuer: 'amex', lastDigits: label.slice(-5), active: true });
const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
const pdf = (name: string) => new File([name], name, { type: 'application/pdf' });

const props = (over: Record<string, unknown> = {}) => {
  const upload = vi.fn(async (data: string, opts?: { hash?: string }): Promise<UploadResult> => { void data; return { url: `https://files/${(opts?.hash ?? 'x').slice(0, 6)}.jpg` }; });
  const scan = vi.fn(async () => ({ scan: { isReceipt: true, date: '2026-10-03', merchant: 'Shell', totalCents: 1000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '' } }));
  const addOne = vi.fn(async (_a: unknown, _b: unknown) => ({ expense: { status: 'waiting' } as never, matchedMissing: false }));
  return {
    holders: [
      { id: 'u7', name: 'Maruthi Ponugupati', cards: [card('c7', 'MARU92069'), { ...card('c8', 'MARU11111'), issuer: 'encore' }] },
      { id: 'u9', name: 'Nocard Person', cards: [] }
    ] as never[],
    ownCards: [] as never[], meId: 'u1', categories: CATEGORIES, today: '2026-10-20', upload, scan, addOne, onSaved: vi.fn(), onClose: vi.fn(), ...over
  };
};
afterEach(cleanup);

const pickHolder = async (name: RegExp | string) => {
  fireEvent.click(document.getElementById('ccr-bulk-holder')!);
  fireEvent.click(await screen.findByRole('option', { name }));
};
const fileInput = () => document.querySelector('input[type=file]') as HTMLInputElement;
const addFiles = async (files: File[]) => { await act(async () => { fireEvent.change(fileInput(), { target: { files } }); }); };
const byEnd = (end: string) => document.querySelector(`[id$="${end}"]`) as HTMLInputElement;
/** A row opens by itself while its file is being read; open it only when it is still shut. */
const ensureOpen = () => { const b = screen.queryByRole('button', { name: 'Fill in' }); if (b) fireEvent.click(b); };
const choose = async (el: HTMLElement, name: RegExp | string) => { fireEvent.click(el); fireEvent.click(await screen.findByRole('option', { name })); };

describe('the cardholder and their card', () => {
  it('has no drop box until a cardholder with a card is chosen, and says when theirs has none', async () => {
    render(<BulkReceiptsForm {...props()} />);
    expect(screen.queryByText('Choose photos or PDFs')).toBeNull();
    await pickHolder(/Nocard Person/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nocard Person doesn’t have a company card set up yet/);
    expect(screen.queryByText('Choose photos or PDFs')).toBeNull();
    await pickHolder(/Maruthi/);
    expect(await screen.findByText('Choose photos or PDFs')).toBeTruthy();
  });

  it('a cardholder with two cards chooses one, and every receipt is saved for them on that card', async () => {
    const p = props();
    render(<BulkReceiptsForm {...p} />);
    await pickHolder(/Maruthi/);
    expect(document.querySelector('.ccr-card-toggle, [role=radiogroup], [role=group]')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /MARU11111|Encore/i }));
    await addFiles([photo('a.jpg')]);
    await waitFor(() => expect(screen.getByText('Needs a category')).toBeTruthy());
    expect(screen.getByText(/Every receipt here goes on/).textContent).toMatch(/MARU11111/);
    ensureOpen();
    await choose(byEnd('-c'), 'Fuel');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save all \(1\)/ })); });
    await waitFor(() => expect(p.addOne).toHaveBeenCalledTimes(1));
    expect(p.addOne.mock.calls[0]![1]).toMatchObject({ onBehalfOf: 'u7', cardId: 'c8', category: 'fuel', batch: { n: 1, of: 1 } });
  });

  it('starting over unlocks the cardholder and empties the list', async () => {
    render(<BulkReceiptsForm {...props()} />);
    await pickHolder(/Maruthi/);
    await addFiles([photo('a.jpg')]);
    await waitFor(() => expect(screen.getByLabelText('Remove receipt 1')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'start over' }));
    expect(screen.queryByLabelText('Remove receipt 1')).toBeNull();
    expect(screen.queryByText(/One cardholder per batch/)).toBeNull();
  });
});

describe('the drop box', () => {
  it('lights up over a drag, takes dropped files, and Choose opens the file picker', async () => {
    render(<BulkReceiptsForm {...props()} />);
    await pickHolder(/Maruthi/);
    const drop = (await screen.findByText('Choose photos or PDFs')).closest('.ccr-bulk-drop')!;
    fireEvent.dragOver(drop);
    expect(drop.className).toMatch(/is-over/);
    fireEvent.dragLeave(drop);
    expect(drop.className).not.toMatch(/is-over/);
    const click = vi.spyOn(fileInput(), 'click');
    fireEvent.click(screen.getByText('Choose photos or PDFs'));
    expect(click).toHaveBeenCalled();
    await act(async () => { fireEvent.drop(drop, { dataTransfer: { files: [photo('a.jpg'), pdf('b.pdf')] } }); });
    await waitFor(() => expect(screen.getByLabelText('Remove receipt 2')).toBeTruthy());
    expect(screen.getByText('Add more photos or PDFs')).toBeTruthy();
    expect(screen.getByText(/2 added/)).toBeTruthy();
  });

  it('a drop with no files, or a file that is not a receipt, adds nothing and says why', async () => {
    render(<BulkReceiptsForm {...props()} />);
    await pickHolder(/Maruthi/);
    const drop = (await screen.findByText('Choose photos or PDFs')).closest('.ccr-bulk-drop')!;
    fireEvent.drop(drop, { dataTransfer: { files: [] } });
    expect(screen.queryByLabelText('Remove receipt 1')).toBeNull();
    await act(async () => { fireEvent.drop(drop, { dataTransfer: { files: [new File(['x'], 'notes.docx', { type: 'application/msword' })] } }); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/notes\.docx/);
  });
});

describe('an opened row', () => {
  const open = async (p = props(), files = [photo('a.jpg')]) => {
    render(<BulkReceiptsForm {...p} />);
    await pickHolder(/Maruthi/);
    await addFiles(files);
    await waitFor(() => expect(screen.getByText('Needs a category')).toBeTruthy());
    ensureOpen();
    return p;
  };

  it('every field changes what is sent', async () => {
    const p = props({ holders: [{ id: 'u7', name: 'Maruthi Ponugupati', cards: [card('c7', 'MARU92069')] }] });
    await open(p);
    fireEvent.change(byEnd('-m'), { target: { value: 'Costco Wholesale' } });
    fireEvent.change(byEnd('-d'), { target: { value: '2026-10-05' } });
    fireEvent.change(byEnd('-t'), { target: { value: '45.50' } });
    await choose(byEnd('-c'), 'Samples');
    // The category's own fields appear: a type (starting on its default), a customer, recurring and a required note.
    expect(byEnd('-s')).toBeTruthy();
    await choose(byEnd('-s'), 'tiles');
    await choose(byEnd('-u'), /Acme Stone/);
    fireEvent.click(screen.getByLabelText(/Recurring every month/));
    fireEvent.change(byEnd('-n'), { target: { value: 'Samples for the Acme job' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save all \(1\)/ })); });
    await waitFor(() => expect(p.addOne).toHaveBeenCalledTimes(1));
    expect(p.addOne.mock.calls[0]![1]).toMatchObject({
      merchant: 'Costco Wholesale', date: '2026-10-05', total: '45.50', category: 'samples', subcategory: 'tiles', customerId: 'c1', customerName: 'Acme Stone', recurring: true, note: 'Samples for the Acme job'
    });
    expect(screen.getByText(/Costco Wholesale/)).toBeTruthy();
  });

  it('picking a category with types starts on its default type, and hidden categories are not offered', async () => {
    await open();
    fireEvent.click(byEnd('-c'));
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(names.some((t) => /Old/.test(t ?? ''))).toBe(false);
    fireEvent.click(screen.getByRole('option', { name: 'Samples' }));
    expect(byEnd('-s').textContent).toMatch(/slabs/);
  });

  it('Enter inside a field does not save the batch', async () => {
    const p = await open();
    const m = byEnd('-m');
    const notPrevented = fireEvent.keyDown(m, { key: 'Enter' });
    expect(notPrevented).toBe(false);
    expect(p.addOne).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(byEnd('-n'), { key: 'Enter' })).toBe(true);
  });

  it('removes a row, and closes and reopens it', async () => {
    await open();
    const row = () => within(screen.getByRole('region', { name: 'Receipt 1' }));
    fireEvent.click(row().getByRole('button', { name: 'Close' }));
    expect(document.querySelector('[id$="-m"]')).toBeNull();
    fireEvent.click(row().getByRole('button', { name: 'Fill in' }));
    expect(byEnd('-m')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove receipt 1'));
    expect(screen.queryByLabelText('Remove receipt 1')).toBeNull();
  });

  it('a PDF row has an icon, not a thumbnail', async () => {
    render(<BulkReceiptsForm {...props()} />);
    await pickHolder(/Maruthi/);
    await addFiles([pdf('a.pdf')]);
    await waitFor(() => expect(screen.getByLabelText('Remove receipt 1')).toBeTruthy());
    expect(document.querySelector('.ccr-bulk-thumb img')).toBeNull();
    expect(document.querySelector('.ccr-bulk-thumb svg')).toBeTruthy();
  });
});

describe('the row chips and the footer after a save', () => {
  it('says Upload failed for a file that would not upload, and Didn’t save then Retry for a refused one, and Done when all are saved', async () => {
    const p = props();
    p.upload.mockRejectedValueOnce(new Error('Too big'));
    render(<BulkReceiptsForm {...p} />);
    await pickHolder(/Maruthi/);
    await addFiles([photo('a.jpg')]);
    expect(await screen.findByText('Upload failed')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove receipt 1'));
    p.addOne.mockRejectedValueOnce(new Error('Card refused'));
    await addFiles([photo('b.jpg')]);
    await waitFor(() => expect(screen.getByText('Needs a category')).toBeTruthy());
    ensureOpen();
    await choose(byEnd('-c'), 'Fuel');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save all \(1\)/ })); });
    expect(await screen.findByText('Didn’t save')).toBeTruthy();
    expect(screen.getByText('Card refused')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Retry 1 not saved/ })); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    expect(screen.getByText('Sent for approval')).toBeTruthy();
  });

  it('shows Uploading and Reading while the file is being worked on, and a row with no merchant by its file name', async () => {
    const p = props();
    let release!: () => void;
    p.upload.mockImplementationOnce(() => new Promise((r) => { release = () => r({ url: 'https://files/1.jpg' } as never); }));
    render(<BulkReceiptsForm {...p} />);
    await pickHolder(/Maruthi/);
    await addFiles([photo('a.jpg')]);
    expect(await screen.findByText('Uploading…')).toBeTruthy();
    expect(screen.getAllByText('a.jpg').length).toBeGreaterThan(0);
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByText('Needs a category')).toBeTruthy());
  });

  it('a file picked with no files does nothing', async () => {
    render(<BulkReceiptsForm {...props()} />);
    await pickHolder(/Maruthi/);
    await act(async () => { fireEvent.change(fileInput(), { target: { files: null } }); });
    expect(screen.queryByLabelText('Remove receipt 1')).toBeNull();
  });

  it('names two receipts that are the same photo, and offers Update the saved one on a repeat that can be merged', async () => {
    const p = props();
    const repeat = { id: 's1', merchant: 'SHELL', date: '2026-10-03', cents: 1000, status: 'waiting', canMerge: true, clearsApprovals: false };
    p.addOne.mockRejectedValue(Object.assign(new Error('repeat'), { repeat }));
    const mergeOne = vi.fn(async () => ({ status: 'waiting' } as never));
    render(<BulkReceiptsForm {...p} mergeOne={mergeOne} />);
    await pickHolder(/Maruthi/);
    await addFiles([photo('a.jpg'), photo('a.jpg')]);
    await waitFor(() => expect(screen.getAllByText('Needs a category')).toHaveLength(2));
    expect(screen.getByText(/Same photo as receipt 1 in this batch/)).toBeTruthy();
    for (const el of document.querySelectorAll('[id$="-c"]')) { fireEvent.click(el); fireEvent.click(await screen.findByRole('option', { name: 'Fuel' })); }
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save all \(2\)/ })); });
    expect((await screen.findAllByText('Looks already saved')).length).toBe(2);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Update the saved one' })[0]!); });
    await waitFor(() => expect(mergeOne).toHaveBeenCalledWith('s1', expect.objectContaining({ onBehalfOf: 'u7' })));
    expect(await screen.findByText('Updated the saved receipt')).toBeTruthy();
  });
});
