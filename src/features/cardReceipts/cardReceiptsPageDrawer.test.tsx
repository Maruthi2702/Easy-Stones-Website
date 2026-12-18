// @vitest-environment jsdom
// The Credit Card Receipts page, an opened receipt: each ⋯ item opens its own pop-up (send back, ask, reopen, void, delete, remind, no
// receipt needed), Approve and Withdraw question run, Upload receipt opens the choice, and the header's ⋯ opens the audit download.
// The API is a fake keyed on the URL, as in cardReceiptsActions.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearCardsCache } from './components/CardsPanel';
import { clearStatementsCache } from './statements/StatementsPanel';

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const ACTIONS = { approve: 'accounting', sendBack: true, ask: true, withdrawAsk: true, answer: false, reopen: true, fillDetails: false, markNoReceipt: true };
const exp = (id: string, o: Record<string, unknown> = {}) => ({
  id, userId: 'u2', holderName: 'Dana Whitfield', cardId: 'c1', cardLabel: 'DANA41008', location: 'Kent', issuer: 'amex', date: '2026-10-03', merchant: `Shop ${id}`, cents: 1000,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '/api/card-receipts/files/img_1700000000001_0123456789abcdef01234567.jpg', lostReason: '', status: 'waiting', approval: null, sentBack: null, voided: null,
  createdAt: '2026-10-03T17:21:00Z', updatedAt: '2026-10-03T17:21:00Z', history: [], mine: false, canDecide: true, actions: ACTIONS, chips: [], ...o
});
const LIST = [exp('a'), exp('m', { status: 'missing', receiptUrl: '', mine: true, actions: { ...ACTIONS, approve: null, sendBack: false, ask: false, withdrawAsk: false, reopen: false } })];

const fake = { posted: [] as { url: string; body: Record<string, unknown> }[] };
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method && init.method !== 'GET') {
    fake.posted.push({ url: u, body: JSON.parse(String(init.body || '{}')) });
    return ok({ expense: { ...LIST[0], status: 'approved' } });
  }
  if (/\/me$/.test(u)) return ok({ user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: { _id: 'c9', userId: 'u1', label: 'ANNC11111', issuer: 'amex', lastDigits: '11111', active: true }, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' });
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [{ id: 'r1', name: 'auto_pay', label: 'Auto-pay', order: 0, active: true, needsDetail: false }] });
  if (/scope=waiting/.test(u)) return ok({ expenses: [LIST[0]] });
  if (/scope=todo/.test(u)) return ok({ expenses: [] });
  if (/scope=all/.test(u)) return ok({ expenses: LIST });
  if (/\/audits/.test(u)) return ok({ audits: [] });
  if (/customers\/dropdown/.test(u)) return ok([]);
  return ok({});
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
const { default: CardReceiptsPage } = await import('./CardReceiptsPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const PERMS = ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'approve_receipts_accounting', 'void_any_card_receipt', 'delete_card_receipts', 'send_receipt_reminders', 'mark_no_receipt', 'export_all_card_receipts', 'manage_company_cards'];
const show = async (permissions = PERMS) => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions }} />); await settle(); };
const text = () => document.body.textContent || '';
const openReceipt = async (merchant = 'Shop a') => { fireEvent.click(screen.getAllByText(merchant)[0]!); await settle(); };
const menuItem = async (name: RegExp | string) => {
  const drawer = document.querySelector('[role=dialog][aria-label*="eceipt"], .ccr-drawer, aside') ?? document.body;
  void drawer;
  fireEvent.click(screen.getAllByRole('button', { name: 'More' }).at(-1)!);
  await settle();
  fireEvent.click(screen.getByRole('menuitem', { name }));
  await settle();
};

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {}; fake.posted = [];
});
afterEach(cleanup);

describe('an opened receipt: the ⋯ menu', () => {
  it.each([
    ['Send back…', 'Send this receipt back?'],
    ['Reopen…', 'Reopen this receipt?'],
    ['Void receipt', 'Void this expense?'],
    ['Delete receipt…', 'Delete this receipt?'],
    ['Send reminder…', 'Send reminder'],
    ['No receipt needed…', 'No receipt needed']
  ])('%s opens its pop-up', async (item, title) => {
    await show();
    await openReceipt();
    await menuItem(item);
    expect(text()).toContain(title);
  });

  it('Ask opens the question form', async () => {
    await show();
    await openReceipt();
    await menuItem(/Ask/);
    expect(text()).toContain('Ask manager / Admin');
  });

  it('Withdraw question sends it and says so', async () => {
    await show();
    await openReceipt();
    await menuItem('Withdraw question');
    expect(fake.posted.some((p) => /\/expenses\/a\/withdraw|withdraw/.test(p.url))).toBe(true);
    expect(text()).toContain('Question withdrawn');
  });
});

describe('an opened receipt: the main button and the receipt that is missing', () => {
  it('Approve receipt approves it and says so', async () => {
    await show();
    await openReceipt();
    fireEvent.click(screen.getByRole('button', { name: 'Approve receipt' }));
    await settle();
    expect(fake.posted.some((p) => /\/expenses\/a\/approve/.test(p.url))).toBe(true);
    expect(text()).toMatch(/Approved|Approval saved/);
  });

  it('a missing receipt offers Upload receipt, which opens the choice, and Lost receipt from there', async () => {
    await show();
    await openReceipt('Shop m');
    fireEvent.click(screen.getByRole('button', { name: /Upload receipt/ }));
    await settle();
    expect(screen.getByRole('dialog', { name: 'Upload receipt' })).toBeTruthy();
    fireEvent.click(screen.getByText('Lost Receipt'));
    await settle();
    expect(text()).toMatch(/Why there’s no receipt/);
  });
});

describe('the header and the round camera', () => {
  it('the header ⋯ opens the audit download', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await settle();
    fireEvent.click(screen.getByText('Download receipts for audit…'));
    await settle();
    expect(text()).toContain('Download receipts for audit');
  });

  it('the round camera opens the choice, and Open Camera shows the camera screen', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add receipt' }));
    await settle();
    expect(screen.getByRole('dialog', { name: /Add receipt|Upload receipt/ })).toBeTruthy();
    fireEvent.click(screen.getByText('Open Camera'));
    await settle();
    expect(document.querySelector('.ccr-cam, [class*=cam]')).toBeTruthy();
  });
});

describe('the tabs', () => {
  it('has the Expenses tab on and the Waiting tab to move to and back', async () => {
    await show();
    const tab = (name: RegExp) => screen.getAllByRole('tab').find((t) => name.test(t.textContent || ''))!;
    expect(tab(/Expenses/).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(tab(/Waiting/));
    await settle();
    expect(tab(/Waiting/).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(tab(/Expenses/));
    await settle();
    expect(tab(/Expenses/).getAttribute('aria-selected')).toBe('true');
  });
});
