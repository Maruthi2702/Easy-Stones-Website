// @vitest-environment jsdom
// Two or three invoices for one payment (2026-11-30): a receipt holds its first file plus up to four more. The form adds and
// removes them, the opened receipt shows how many there are, and the full-size viewer steps through them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ExpenseDrawer from './ExpenseDrawer';
import ExpenseForm from './ExpenseForm';

const CATEGORIES = [{ _id: 'k3', name: 'fuel', label: 'Fuel', order: 2, active: true, fields: { customer: false, attendees: false, purpose: false, recurring: false } }];
const file = (n: number, kind = 'webp') => `https://res.cloudinary.com/test/CardReceipts/img_${n}.${kind}`;
const saved = (o: Record<string, unknown> = {}) => ({
  id: 'x1', userId: 'u1', holderName: 'Krish', cardId: 'c1', cardLabel: 'MARU92069', location: 'Seattle', date: '2026-11-02',
  merchant: 'CONCENTRA ADDISON TX', cents: 30700, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', subcategory: '',
  customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false, receiptUrl: file(1), moreReceipts: [], lostReason: '', status: 'waiting',
  approval: null, sentBack: null, voided: null, createdAt: '2026-11-24T13:53:00Z', updatedAt: '2026-11-24T13:53:00Z', history: [], mine: true, canDecide: false,
  actions: { approve: null, sendBack: false, ask: false, withdrawAsk: false, answer: false, reopen: false, fillDetails: false }, chips: [], ...o
});
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';
const pdf = (name: string) => new File([`%PDF-1.4 ${name}`], `${name}.pdf`, { type: 'application/pdf' });

Element.prototype.scrollIntoView = () => {};
afterEach(() => { cleanup(); });

describe('the form', () => {
  const open = (expense: Record<string, unknown>, onSave = vi.fn(async (_body: unknown) => undefined)) => {
    let n = 100;
    const upload = vi.fn(async () => ({ url: file(++n, 'pdf') }));
    render(<ExpenseForm expense={expense as never} cardLabel="MARU92069" holderName="Krish" today="2026-11-30" categories={CATEGORIES as never}
      upload={upload} onSave={onSave} onClose={() => {}} />);
    return { upload, onSave };
  };
  const picker = () => document.querySelector('input[type="file"][multiple]') as HTMLInputElement;

  it('adds every file picked, in order, and saves them after the first', async () => {
    const { upload, onSave } = open(saved());
    expect(text()).toContain('Add another file');
    fireEvent.change(picker(), { target: { files: [pdf('invoice-b'), pdf('invoice-c')] } });
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(text()).toContain('File 2');
    expect(text()).toContain('File 3');
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![0]).toMatchObject({ receiptUrl: file(1), moreReceipts: [file(101, 'pdf'), file(102, 'pdf')] });
  });

  it('takes a file off with its ✕', async () => {
    const { onSave } = open(saved({ moreReceipts: [file(2), file(3)] }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove file 2' }));
    expect(text()).not.toContain('File 3');
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ moreReceipts: [file(3)] });
  });

  it('stops offering more at five files in all, and leaves out any picked beyond that', async () => {
    const { upload } = open(saved({ moreReceipts: [file(2), file(3), file(4)] }));
    fireEvent.change(picker(), { target: { files: [pdf('one'), pdf('two')] } });
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(text()).toContain('1 was left out');
    expect(screen.queryByRole('button', { name: /Add another file/ })).toBeNull();
    expect(text()).toContain('5 files is the most');
  });

  it('is not offered on a lost receipt', () => {
    open(saved({ receiptUrl: '', lostReason: 'The printer jammed at the pump' }));
    expect(screen.queryByRole('button', { name: /Add another file/ })).toBeNull();
  });
});

describe('reading all the files together', () => {
  const read = (over: Record<string, unknown> = {}) => ({
    isReceipt: true, date: '2026-11-12', merchant: 'Concentra', totalCents: 10000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', ...over
  });
  const open = async (second: Record<string, unknown>) => {
    let n = 200;
    const upload = vi.fn(async () => ({ url: file(++n, 'pdf') }));
    // The first file alone reads as page 1 (total $100); all the files together as the whole payment.
    const scan = vi.fn(async (u: string | readonly string[]) => ({ scan: Array.isArray(u) ? read({ totalCents: 30700, merchant: 'Concentra Addison', ...second }) : read() }));
    const onSave = vi.fn(async (_body: unknown) => undefined);
    render(<ExpenseForm initialFile={pdf('page1')} cardLabel="MARU92069" holderName="Krish" today="2026-11-30" categories={CATEGORIES as never}
      upload={upload} scan={scan as never} onSave={onSave} onClose={() => {}} />);
    await settle();
    return { scan, onSave };
  };
  const addFile = async () => {
    fireEvent.change(document.querySelector('input[type="file"][multiple]') as HTMLInputElement, { target: { files: [pdf('page2')] } });
    await settle();
  };
  const send = async (onSave: ReturnType<typeof vi.fn>) => {
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    return onSave.mock.calls[0]![0] as Record<string, unknown>;
  };

  it('reads the first file alone, then every file together when another is added, and fixes the total', async () => {
    const { scan, onSave } = await open({});
    expect(scan).toHaveBeenCalledTimes(1);
    // Read while it uploads (2026-12-21): the first file alone is read from its bytes, not fetched back by its address.
    expect(scan.mock.calls[0]![0]).toEqual({ data: expect.stringMatching(/^data:application\/pdf;base64,/) });
    expect(text()).toContain('$100.00');
    await addFile();
    expect(scan).toHaveBeenCalledTimes(2);
    expect(scan.mock.calls[1]![0]).toHaveLength(2);
    expect(text()).toContain('Read all 2 files together');
    expect(text()).toContain('$307.00');
    const body = await send(onSave);
    // The reader's own earlier guesses (page 1's total, the merchant) gave way; the date it had right stays.
    expect(body).toMatchObject({ total: '307.00', merchant: 'Concentra Addison', date: '2026-11-12', moreReceipts: [file(202, 'pdf')] });
  });

  it('never replaces what the person typed', async () => {
    const { onSave } = await open({});
    fireEvent.click(screen.getByRole('button', { name: /^Merchant / }));
    fireEvent.change(document.getElementById('ccr-merchant') as HTMLInputElement, { target: { value: 'Concentra (my label)' } });
    await addFile();
    const body = await send(onSave);
    expect(body).toMatchObject({ merchant: 'Concentra (my label)', total: '307.00' });
  });

  it('warns, without blocking, when the files look like different payments', async () => {
    const { onSave } = await open({ onePayment: false });
    await addFile();
    expect(text()).toContain('These files look like different payments');
    expect(await send(onSave)).toMatchObject({ moreReceipts: [expect.any(String)] });
  });

  it('takes the warning away when the extra file is removed', async () => {
    await open({ onePayment: false });
    await addFile();
    fireEvent.click(screen.getByRole('button', { name: 'Remove file 2' }));
    expect(text()).not.toContain('These files look like different payments');
  });
});

describe('opened with several files from the Upload window', () => {
  it('uploads them all, reads them together once, and saves them as one receipt', async () => {
    let n = 300;
    const upload = vi.fn(async () => ({ url: file(++n, 'pdf') }));
    const scan = vi.fn(async (_u: string | readonly string[]) => ({ scan: { isReceipt: true, date: '2026-11-12', merchant: 'Concentra', totalCents: 30700, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel' } }));
    const onSave = vi.fn(async (_body: unknown) => undefined);
    render(<ExpenseForm initialFile={pdf('page1')} initialMore={[pdf('page2'), pdf('slip')]} cardLabel="MARU92069" holderName="Krish" today="2026-11-30"
      categories={CATEGORIES as never} upload={upload} scan={scan as never} onSave={onSave} onClose={() => {}} />);
    await settle();
    expect(upload).toHaveBeenCalledTimes(3);
    // One reading, of all three files, the first file first. Nothing was read on its own.
    expect(scan).toHaveBeenCalledTimes(1);
    expect(scan.mock.calls[0]![0]).toEqual([file(301, 'pdf'), file(302, 'pdf'), file(303, 'pdf')]);
    expect(text()).toContain('Read all 3 files together');
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await settle();
    expect(onSave.mock.calls[0]![0]).toMatchObject({ receiptUrl: file(301, 'pdf'), moreReceipts: [file(302, 'pdf'), file(303, 'pdf')], total: '307.00' });
  });

  it('uploads every file when the reader is not set up, and asks for the details', async () => {
    let n = 400;
    const upload = vi.fn(async () => ({ url: file(++n, 'pdf') }));
    render(<ExpenseForm initialFile={pdf('page1')} initialMore={[pdf('page2')]} cardLabel="MARU92069" holderName="Krish" today="2026-11-30"
      categories={CATEGORIES as never} upload={upload} onSave={async () => undefined} onClose={() => {}} />);
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    // Nothing can be read, so the form asks for the merchant and total.
    expect(document.getElementById('ccr-merchant')).not.toBeNull();
  });
});

describe('the opened receipt', () => {
  const drawer = (expense: Record<string, unknown>) => render(
    <ExpenseDrawer expense={expense as never} categories={CATEGORIES as never} canEdit canVoid={false} onEdit={() => {}} onVoid={() => {}}
      onApprove={async () => {}} onAnswer={async () => {}} onSendBack={() => {}} onReturn={async () => {}} onAsk={() => {}} onWithdrawAsk={async () => {}}
      onReopen={() => {}} onRemind={() => {}} onFillDetails={async () => {}} onClose={() => {}} />);

  it('says how many files there are and steps through them in the viewer', () => {
    drawer(saved({ moreReceipts: [file(2), file(3)] }));
    fireEvent.click(screen.getByRole('button', { name: /View the receipt from CONCENTRA ADDISON TX full size/ }));
    expect(text()).toContain('1 of 3');
    expect((screen.getByAltText('Receipt file 1 of 3') as HTMLImageElement).src).toBe(file(1));
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect(text()).toContain('2 of 3');
    expect((screen.getByAltText('Receipt file 2 of 3') as HTMLImageElement).src).toBe(file(2));
    expect((screen.getByRole('button', { name: 'Previous file' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
    expect((screen.getByRole('button', { name: 'Next file' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows nothing new for a receipt with one file', () => {
    drawer(saved());
    expect(text()).toContain('View full size');
    fireEvent.click(screen.getByRole('button', { name: /full size/ }));
    expect(screen.queryByRole('button', { name: 'Next file' })).toBeNull();
    expect(screen.getByAltText('The receipt')).toBeTruthy();
  });
});
