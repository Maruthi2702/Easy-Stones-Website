// @vitest-environment jsdom
// The Credit Card Receipts page, Accounting's side: Export… builds the right file for the period, bank and format asked (and says why when the
// server cut it short), and the ticked receipts are voided or deleted one by one with the refusals named. The API is a fake keyed on the URL.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearCardsCache } from './components/CardsPanel';
import { clearStatementsCache } from './statements/StatementsPanel';

const files = vi.hoisted(() => ({ writeExcel: vi.fn(async (..._a: unknown[]) => {}), writePdf: vi.fn(async (..._a: unknown[]) => {}) }));
vi.mock('./exportFiles', () => files);

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const exp = (id: string, o: Record<string, unknown> = {}) => ({
  id, userId: 'u2', holderName: 'Dana Whitfield', cardId: 'c1', cardLabel: 'DANA41008', location: 'Kent', issuer: 'amex', date: '2026-10-03', merchant: `Shop ${id}`, cents: 1000,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '/api/card-receipts/files/img_1700000000001_0123456789abcdef01234567.jpg', lostReason: '', status: 'approved', approval: null, sentBack: null, voided: null,
  createdAt: '2026-10-03T17:21:00Z', updatedAt: '2026-10-03T17:21:00Z', history: [], mine: false, canDecide: false, ...o
});
const LIST = [exp('a'), exp('b'), exp('c', { voided: { at: '2026-10-05T00:00:00Z', by: 'x', reason: 'dup' } })];

const fake = { asked: [] as string[], posted: [] as { url: string; body: Record<string, unknown> }[], exportAnswer: { expenses: LIST } as Record<string, unknown>, refuse: '' };
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method && init.method !== 'GET') {
    fake.posted.push({ url: u, body: JSON.parse(String(init.body || '{}')) });
    if (fake.refuse && u.includes(`/expenses/${fake.refuse}`)) return ok({ message: 'A charge on a bank statement can’t be removed' }, 409);
    return ok({ expense: LIST[0], deleted: true });
  }
  fake.asked.push(u);
  if (/\/expenses\/export/.test(u)) return ok(fake.exportAnswer);
  if (/\/me$/.test(u)) return ok({ user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: null, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' });
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [] });
  if (/scope=waiting/.test(u) || /scope=todo/.test(u)) return ok({ expenses: [] });
  if (/scope=all/.test(u)) return ok({ expenses: LIST });
  if (/customers\/dropdown/.test(u)) return ok([]);
  return ok({});
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
const { default: CardReceiptsPage } = await import('./CardReceiptsPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const show = async (permissions: string[]) => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', permissions }} />); await settle(); };
const text = () => document.body.textContent || '';

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {};
  fake.asked = []; fake.posted = []; fake.exportAnswer = { expenses: LIST }; fake.refuse = ''; files.writeExcel.mockClear(); files.writePdf.mockClear();
});
afterEach(cleanup);

const openExport = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  await settle();
  fireEvent.click(screen.getByText('Export…'));
  await settle();
};
const pickIn = async (id: string, choice: RegExp | string) => {
  fireEvent.click(document.getElementById(id)!);
  await settle();
  fireEvent.click([...document.querySelectorAll('[role="option"]')].find((o) => (typeof choice === 'string' ? o.textContent === choice : choice.test(o.textContent || '')))!);
};
const download = async () => { fireEvent.click(screen.getByRole('button', { name: 'Download' })); await settle(); };
const ALL = ['view_all_card_receipts', 'export_card_receipts', 'export_all_card_receipts'];

describe('Export…', () => {
  it('builds this month’s Excel from the server’s export, leaving out voided receipts, and says how many', async () => {
    await show(ALL);
    await openExport();
    await download();
    expect(fake.asked.some((u) => /\/expenses\/export\?.*month=2026-10/.test(u))).toBe(true);
    expect(files.writeExcel).toHaveBeenCalledTimes(1);
    const [list, , file] = files.writeExcel.mock.calls[0] as unknown as [{ id: string }[], unknown, string];
    expect(list.map((e) => e.id)).toEqual(['a', 'b']);
    expect(file).toBe('card-receipts-2026-10.xlsx');
    expect(text()).toContain('Downloaded 2 expenses');
  });

  it('builds a PDF with the period in words', async () => {
    await show(ALL);
    await openExport();
    await pickIn('ccr-ex-format', 'PDF');
    await download();
    expect(files.writePdf).toHaveBeenCalledTimes(1);
    const args = files.writePdf.mock.calls[0] as unknown as [unknown, unknown, string, string];
    expect(args[3]).toBe('card-receipts-2026-10.pdf');
    expect(args[2]).toMatch(/October 2026/);
    expect(files.writeExcel).not.toHaveBeenCalled();
  });

  it('every month asks the server for them all, for the bank picked', async () => {
    await show(ALL);
    await openExport();
    await pickIn('ccr-ex-months', 'All months');
    await pickIn('ccr-ex-bank', 'Encore');
    await download();
    expect(fake.asked.some((u) => /\/expenses\/export\?bank=encore$/.test(u))).toBe(true);
    expect(files.writeExcel.mock.calls[0]![2]).toBe('card-receipts-all-encore.xlsx');
    expect(text()).toContain('Downloaded 2 expenses');
  });

  it('refuses to write every month when the server cut the list short, and says so in the pop-up', async () => {
    fake.exportAnswer = { expenses: LIST, truncated: true };
    await show(ALL);
    await openExport();
    await pickIn('ccr-ex-months', 'All months');
    await download();
    expect(files.writeExcel).not.toHaveBeenCalled();
    expect(document.querySelector('.ccr-form-error')!.textContent).toMatch(/too many receipts for one file/);
  });

  it('says the month is too big and what to do when it was cut short', async () => {
    fake.exportAnswer = { expenses: LIST, truncated: true };
    await show(ALL);
    await openExport();
    await download();
    expect(files.writeExcel).not.toHaveBeenCalled();
    expect(document.querySelector('.ccr-form-error')!.textContent).toMatch(/This month has too many receipts for one file\. Pick one card or use a shorter custom range/);
  });
});

describe('voiding and deleting ticked receipts', () => {
  const ticked = async (permissions: string[]) => {
    await show(permissions);
    fireEvent.click(screen.getByLabelText(/Select Shop a/));
    fireEvent.click(screen.getByLabelText(/Select Shop b/));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await settle();
  };
  const reason = (v: string) => fireEvent.change(document.querySelector('#ccr-bulk-reason')!, { target: { value: v } });

  it('voids them one by one with the one reason, and says how many went', async () => {
    await ticked(['view_all_card_receipts', 'void_any_card_receipt']);
    fireEvent.click(screen.getByText('Void 2 selected…'));
    await settle();
    reason('Duplicates');
    fireEvent.click(screen.getByRole('button', { name: 'Void 2' }));
    await settle();
    const voids = fake.posted.filter((p) => /\/void$/.test(p.url));
    expect(voids.map((p) => p.url.split('/expenses/')[1]!.split('/')[0])).toEqual(['a', 'b']);
    expect(voids.every((p) => p.body.reason === 'Duplicates')).toBe(true);
    expect(text()).toContain('2 receipts voided');
  });

  it('names the one the server refused and still voids the rest', async () => {
    fake.refuse = 'b';
    await ticked(['view_all_card_receipts', 'void_any_card_receipt']);
    fireEvent.click(screen.getByText('Void 2 selected…'));
    await settle();
    reason('Duplicates');
    fireEvent.click(screen.getByRole('button', { name: 'Void 2' }));
    await settle();
    expect(document.querySelector('.ccr-form-error')!.textContent).toMatch(/Shop b \$10\.00: A charge on a bank statement can’t be removed/);
    expect(text()).toContain('1 receipt voided');
  });

  it('deletes them with a reason of five characters or more', async () => {
    await ticked(['view_all_card_receipts', 'delete_card_receipts']);
    fireEvent.click(screen.getByText('Delete 2 selected…'));
    await settle();
    reason('Entered twice by mistake');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2' }));
    await settle();
    const deletes = fake.posted.filter((p) => p.url.includes('/expenses/') && !/\/void$/.test(p.url));
    expect(deletes).toHaveLength(2);
    expect(text()).toContain('2 receipts deleted');
  });
});
