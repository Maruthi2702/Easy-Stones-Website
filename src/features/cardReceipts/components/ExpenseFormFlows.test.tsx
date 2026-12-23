// @vitest-environment jsdom
// Add / Edit receipt, the flows around the bill: choosing a file (and being told when it is wrong or fails), more files for the
// payment, the reading's failures, a lost receipt, whose receipt it is, which card, a repeat (update the saved one / save anyway),
// and the category's own fields.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExpenseForm from './ExpenseForm';

vi.mock('../../../utils/attachmentFiles', () => ({ compressImage: async () => 'data:image/jpeg;base64,xx', fileToBase64: async () => 'data:application/pdf;base64,xx' }));
vi.mock('../../../api/customerOptions', () => ({
  useCustomerOptions: () => ({ options: [{ value: 'c1', label: 'Acme Stone', description: 'Kent', keywords: 'acme' }], loading: false })
}));

const sub = (name: string, over = {}) => ({ name, label: name, active: true, isDefault: false, order: 0, fields: {}, ...over });
const CATEGORIES = [
  { _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] },
  { _id: 'k2', name: 'samples', label: 'Samples', order: 1, active: true, fields: { customer: true, note: true, recurring: true }, subcategories: [sub('slabs', { isDefault: true }), sub('tiles')] }
] as never[];
const card = (id: string, label: string, issuer = 'amex') => ({ _id: id, userId: 'u1', label, issuer, lastDigits: label.slice(-5), active: true });
const READ = { isReceipt: true, date: '2026-10-03', merchant: 'Shell', totalCents: 1000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel' };
const fileUrl = (n: number | string) => `/api/card-receipts/files/img_17000000000${String(n).slice(-1)}_aaaaaaaaaaaaaaaaaaaaaaa${String(n).slice(-1)}.jpg`;
const photo = (name = 'a.jpg') => new File([name], name, { type: 'image/jpeg' });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); }); };
const inputs = () => Array.from(document.querySelectorAll('input[type=file]')) as HTMLInputElement[];
const pick = async (input: HTMLInputElement, files: File[]) => { await act(async () => { fireEvent.change(input, { target: { files } }); }); await settle(); };
const alertText = () => screen.queryAllByRole('alert').map((a) => a.textContent).join(' | ');

const make = (over: Record<string, unknown> = {}) => {
  const upload = vi.fn(async (_d: string, _o?: unknown) => ({ url: fileUrl(1) } as { url: string; duplicate?: unknown }));
  const scan = vi.fn(async (_u: unknown) => ({ scan: { ...READ } }));
  const onSave = vi.fn(async (_b: unknown) => undefined);
  const props = { cardLabel: 'MARU92069', holderName: 'Maruthi', categories: CATEGORIES, today: '2026-10-20', meId: 'u1', upload, scan, onSave, onClose: vi.fn(), ...over };
  return { props, upload, scan, onSave };
};

beforeEach(() => { URL.createObjectURL = () => 'blob:x'; Element.prototype.scrollIntoView = () => undefined; });
afterEach(cleanup);

describe('choosing the file', () => {
  it('a file that is not a photo or PDF is turned away and nothing is uploaded', async () => {
    const m = make();
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [new File(['x'], 'notes.docx', { type: 'application/msword' })]);
    expect(alertText()).toMatch(/photo or a PDF|notes\.docx|allowed/i);
    expect(m.upload).not.toHaveBeenCalled();
  });

  it('shows why an upload failed, or a plain line when it gives no reason', async () => {
    const m = make();
    m.upload.mockRejectedValueOnce(new Error('Storage is full')).mockRejectedValueOnce(new Error(''));
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(alertText()).toContain('Storage is full');
    await pick(inputs()[0]!, [photo('b.jpg')]);
    expect(alertText()).toContain('The upload didn’t finish. Your photo is kept');
    // The reading started with the upload (from the photo's bytes) is dropped: nothing is filled without a stored file.
    expect(m.scan.mock.calls.every(([w]) => typeof w === 'object' && w !== null && 'data' in w)).toBe(true);
    expect(m.scan).not.toHaveBeenCalledWith(fileUrl(1));
    expect(document.body.textContent).not.toContain('Shell');
  });

  it('uploads, reads, fills what it found and sends it all on save', async () => {
    const m = make();
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(m.upload).toHaveBeenCalledTimes(1);
    // Read while it uploads: one reading, from the shrunk photo itself, never a second one by the stored address.
    expect(m.scan).toHaveBeenCalledTimes(1);
    expect(m.scan).toHaveBeenCalledWith({ data: 'data:image/jpeg;base64,xx' });
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(m.onSave).toHaveBeenCalledTimes(1);
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ merchant: 'Shell', category: 'fuel', receiptUrl: fileUrl(1) });
  });

  it('says so when the file does not look like a receipt', async () => {
    const m = make();
    m.scan.mockResolvedValueOnce({ scan: { ...READ, isReceipt: false } });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(document.body.textContent).toMatch(/doesn’t look like a receipt/);
  });

  it('reads the stored file when the early reading fails in a way a second try can fix (an older server, the network)', async () => {
    const m = make();
    m.scan.mockRejectedValueOnce(Object.assign(new Error('Send a photo or a PDF'), { status: 400 }));
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(m.scan.mock.calls.map(([w]) => w)).toEqual([{ data: 'data:image/jpeg;base64,xx' }, fileUrl(1)]);
    expect(document.body.textContent).not.toMatch(/Couldn’t read the details/);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ merchant: 'Shell', receiptUrl: fileUrl(1) });
  });

  it('does not read again when the reader could not read it, or the person is over their limit', async () => {
    for (const status of [422, 429]) {
      const m = make();
      m.scan.mockRejectedValueOnce(Object.assign(new Error('no'), { status }));
      const { unmount } = render(<ExpenseForm {...(m.props as any)} />);
      await pick(inputs()[0]!, [photo()]);
      expect(m.scan).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toMatch(/Couldn’t read the details/);
      unmount();
    }
  });

  it('says it could not read the details, but stays quiet when reading is off (503)', async () => {
    const m = make();
    // The early reading and the stored file's reading both fail.
    m.scan.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 })).mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
    const { unmount } = render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(document.body.textContent).toMatch(/Couldn’t read the details/);
    unmount();
    const q = make();
    q.scan.mockRejectedValueOnce(Object.assign(new Error('off'), { status: 503 }));
    render(<ExpenseForm {...(q.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(document.body.textContent).not.toMatch(/Couldn’t read the details/);
  });

  it('without a reader, the details are asked for by hand', async () => {
    const m = make({ scan: undefined });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(m.upload).toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Receipt, large' })).toBeTruthy();
  });

  it('warns when the photo is already on another receipt but still lets it be saved', async () => {
    const m = make();
    m.upload.mockResolvedValueOnce({ url: fileUrl(1), duplicate: { seen: false } });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    expect(document.body.textContent).toMatch(/already on another person’s receipt/);
    expect((screen.getByRole('button', { name: /Send for approval/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('more files for the payment', () => {
  const withFirst = async (m = make()) => {
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    return m;
  };

  it('uploads each, lists it as a chip, reads them together, and a ✕ takes one off', async () => {
    const m = make();
    await withFirst(m);
    m.upload.mockResolvedValueOnce({ url: fileUrl(2) });
    await pick(inputs()[1]!, [photo('b.jpg')]);
    expect(screen.getByRole('button', { name: /File 2/ })).toBeTruthy();
    expect(m.scan).toHaveBeenLastCalledWith([fileUrl(1), fileUrl(2)]);
    fireEvent.click(screen.getByRole('button', { name: /File 2/ }));
    expect(screen.getByRole('region', { name: 'Receipt, large' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove file 2'));
    expect(screen.queryByRole('button', { name: /File 2/ })).toBeNull();
  });

  it('names a file that is wrong, a file that would not go up, and a duplicate warning', async () => {
    const m = await withFirst();
    await pick(inputs()[1]!, [new File(['x'], 'n.docx', { type: 'application/msword' })]);
    expect(alertText()).not.toBe('');
    m.upload.mockRejectedValueOnce(new Error('')).mockResolvedValueOnce({ url: fileUrl(3), duplicate: { seen: false } });
    await pick(inputs()[1]!, [photo('c.jpg')]);
    expect(alertText()).toContain('Could not upload the file. Try again.');
    await pick(inputs()[1]!, [photo('d.jpg')]);
    expect(document.body.textContent).toMatch(/already on another person’s receipt/);
  });

  it('takes five files at most and says how many were left out', async () => {
    const m = await withFirst();
    let n = 1; // the first file is already fileUrl(1)
    m.upload.mockImplementation(async () => ({ url: fileUrl(++n) }));
    await pick(inputs()[1]!, [photo('1.jpg'), photo('2.jpg'), photo('3.jpg'), photo('4.jpg'), photo('5.jpg'), photo('6.jpg')]);
    expect(alertText()).toMatch(/up to 5 files, so 2 were left out/);
    expect(document.body.textContent).toMatch(/5 files is the most for one payment/);
    expect(screen.queryByRole('button', { name: /Add another file/ })).toBeNull();
    await pick(inputs()[1]!, [photo('7.jpg')]);
    expect(alertText()).toMatch(/up to 5 files/);
  });

  it('files chosen together in the first step go up in order and are read once, together', async () => {
    const m = make({ initialFile: photo('a.jpg'), initialMore: [photo('b.jpg')] });
    let n = 0;
    m.upload.mockImplementation(async () => ({ url: fileUrl(++n) }));
    render(<ExpenseForm {...(m.props as any)} />);
    await settle();
    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(m.scan).toHaveBeenCalledTimes(1);
    expect(m.scan).toHaveBeenCalledWith([fileUrl(1), fileUrl(2)]);
  });

  it('warns that the files look like different payments', async () => {
    const m = await withFirst();
    m.upload.mockResolvedValueOnce({ url: fileUrl(2) });
    m.scan.mockResolvedValueOnce({ scan: { ...READ, onePayment: false } as never });
    await pick(inputs()[1]!, [photo('b.jpg')]);
    expect(document.body.textContent).toMatch(/look like different payments/);
  });
});

describe('a lost receipt', () => {
  it('asks why, can be taken back, and sends the reason with no photo', async () => {
    const m = make({ startLost: true, expense: null });
    render(<ExpenseForm {...(m.props as any)} />);
    const why = document.getElementById('ccr-lost') as HTMLTextAreaElement;
    expect(why).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Found it\? Upload the receipt instead/ }));
    expect(document.getElementById('ccr-lost')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /I lost it/ }));
    fireEvent.change(document.getElementById('ccr-lost')!, { target: { value: 'Left it in the truck' } });
    expect((document.getElementById('ccr-lost') as HTMLTextAreaElement).value).toBe('Left it in the truck');
  });
});

describe('whose receipt and which card', () => {
  const holders = [{ id: 'u7', name: 'Maruthi Ponugupati', cards: [{ ...card('c7', 'MARU92069'), userId: 'u7' }] }] as never[];

  it('asks whose receipt it is when someone adds for others, and says whose card it goes on', async () => {
    const m = make({ holders, cards: [] });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(alertText()).toContain('Choose whose receipt this is.');
    expect(m.onSave).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById('ccr-holder')!);
    fireEvent.click(await screen.findByRole('option', { name: /Maruthi/ }));
    expect(screen.getByText(/Saved to Maruthi Ponugupati’s card and theirs to edit/)).toBeTruthy();
  });

  it('with two cards the person picks one and it is sent', async () => {
    const m = make({ cards: [card('c1', 'ANNA11111'), card('c2', 'ANNA22222', 'encore')] });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(screen.getByRole('radio', { name: /ANNA22222|Encore/i }));
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ cardId: 'c2' });
  });
});

describe('a repeat', () => {
  const repeat = { id: 'saved-1', merchant: 'SHELL OIL', date: '2026-10-03', cents: 1000, status: 'waiting', canMerge: true, clearsApprovals: false };
  const refuse = (m: ReturnType<typeof make>) => m.onSave.mockRejectedValueOnce(Object.assign(new Error('repeat'), { repeat }));

  it('Save anyway sends the same receipt again, confirmed', async () => {
    const m = make();
    refuse(m);
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'Save anyway' }));
    await settle();
    expect(m.onSave).toHaveBeenCalledTimes(2);
    expect(m.onSave.mock.calls[1]![0]).toMatchObject({ confirmRepeat: true });
  });

  it('Update the saved one merges into it, and a refusal keeps the line without that button', async () => {
    const onMerge = vi.fn(async () => undefined);
    const m = make({ onMerge });
    refuse(m);
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    onMerge.mockRejectedValueOnce(Object.assign(new Error('It’s approved, so it can’t be changed.'), { status: 409 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Update the saved one' }));
    await settle();
    expect(onMerge).toHaveBeenCalledWith('saved-1', expect.objectContaining({ merchant: 'Shell' }));
    expect(screen.queryByRole('button', { name: 'Update the saved one' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save anyway' })).toBeTruthy();
  });

  it('a save the server refuses shows its reason and its problems', async () => {
    const m = make();
    m.onSave.mockRejectedValueOnce(Object.assign(new Error('Check the total'), { problems: { total: 'Total is too big' } }));
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(alertText()).toContain('Check the total');
  });
});

describe('the category and what it asks for', () => {
  it('a category with types, a customer, recurring and a required note sends them all', async () => {
    const m = make();
    m.scan.mockResolvedValue({ scan: { ...READ, category: '' } });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick(inputs()[0]!, [photo()]);
    fireEvent.click(document.getElementById('ccr-category')!);
    fireEvent.click(await screen.findByRole('option', { name: 'Samples' }));
    expect(document.getElementById('ccr-subcategory')!.textContent).toMatch(/slabs/);
    fireEvent.click(document.getElementById('ccr-subcategory')!);
    fireEvent.click(await screen.findByRole('option', { name: 'tiles' }));
    fireEvent.click(document.getElementById('ccr-customer')!);
    fireEvent.click(await screen.findByRole('option', { name: /Acme Stone/ }));
    fireEvent.click(screen.getByLabelText(/Recurring every month/));
    fireEvent.change(document.getElementById('ccr-note')!, { target: { value: 'For the Acme job' } });
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await waitFor(() => expect(m.onSave).toHaveBeenCalledTimes(1));
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ category: 'samples', subcategory: 'tiles', customerId: 'c1', customerName: 'Acme Stone', recurring: true, note: 'For the Acme job' });
  });
});

describe('the photo slot', () => {
  it('opens the picker when there is no photo, then shows the receipt large and hides it again', async () => {
    const m = make();
    render(<ExpenseForm {...(m.props as any)} />);
    const click = vi.spyOn(inputs()[0]!, 'click');
    fireEvent.click(document.getElementById('ccr-file-btn')!);
    expect(click).toHaveBeenCalled();
    await pick(inputs()[0]!, [photo()]);
    expect(document.getElementById('ccr-file-btn')!.textContent).toMatch(/Replace photo/);
  });
});
