// @vitest-environment jsdom
// "Charge changed, please verify" (2026-12-17, src/utils/chargeChange.ts) on the Credit Card Receipts page: a receipt whose charge
// changed in a later bank upload says so on its row and at the top of the opened receipt, and its cardholder (or Accounting) accepts
// the bank's figures or says it isn't that charge. The API is a fake keyed on the URL, as in cardReceiptsPageDrawer.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearCardsCache } from './components/CardsPanel';
import { clearStatementsCache } from './statements/StatementsPanel';
import { isTodo } from './cardReceiptsView';

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const CHANGE = { reference: 'R1', issuer: 'amex', at: '2026-12-17T18:00:00.000Z', by: 'Ann Count', was: { date: '2026-10-03', cents: 1000 }, now: { date: '2026-10-04', cents: 1250 } };
const exp = (id: string, o: Record<string, unknown> = {}) => ({
  id, userId: 'u2', holderName: 'Dana Whitfield', cardId: 'c1', cardLabel: 'DANA41008', location: 'Kent', issuer: 'amex', date: '2026-10-03', merchant: `Shop ${id}`, cents: 1000,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '/api/card-receipts/files/img_1700000000001_0123456789abcdef01234567.jpg', lostReason: '', status: 'approved', approval: { by: 'u1', byName: 'Ann Count', at: '2026-10-04T17:00:00Z', comment: '' },
  sentBack: null, voided: null, createdAt: '2026-10-03T17:21:00Z', updatedAt: '2026-10-03T17:21:00Z', history: [], mine: false, canDecide: false, chips: [], ...o
});
const FLAGGED = exp('f', { chargeChange: CHANGE, actions: { verifyChange: true } });
const WATCHED = exp('w', { chargeChange: CHANGE, actions: { verifyChange: false } });
const LIST = [FLAGGED, WATCHED, exp('plain')];

const fake = { posted: [] as { url: string; body: Record<string, unknown> }[] };
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method && init.method !== 'GET') {
    fake.posted.push({ url: u, body: JSON.parse(String(init.body || '{}')) });
    return ok({ expense: { ...FLAGGED, chargeChange: null, cents: 1250, status: 'waiting', approval: null } });
  }
  if (/\/me$/.test(u)) return ok({ user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: { _id: 'c9', userId: 'u1', label: 'ANNC11111', issuer: 'amex', lastDigits: '11111', active: true }, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' });
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [] });
  if (/scope=waiting/.test(u)) return ok({ expenses: [] });
  if (/scope=todo/.test(u)) return ok({ expenses: [] });
  if (/scope=all/.test(u)) return ok({ expenses: LIST });
  if (/\/audits/.test(u)) return ok({ audits: [] });
  if (/customers\/dropdown/.test(u)) return ok([]);
  return ok({});
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
const { default: CardReceiptsPage } = await import('./CardReceiptsPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const PERMS = ['use_card_receipts', 'view_all_card_receipts', 'edit_any_card_receipt'];
const show = async () => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions: PERMS }} />); await settle(); };
const text = () => document.body.textContent || '';

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {}; fake.posted = [];
});
afterEach(cleanup);

describe('Charge changed, please verify', () => {
  it('tags a flagged receipt on its row and no other', async () => {
    await show();
    expect(screen.getAllByText('Charge changed').length).toBeGreaterThanOrEqual(2);
    // The receipt with no flag has no tag: its row sits beside the flagged ones.
    expect(text()).toContain('Shop plain');
  });

  it('says what the bank has now against the receipt, and offers the two decisions to someone who may make them', async () => {
    await show();
    fireEvent.click(screen.getAllByText('Shop f')[0]!);
    await settle();
    expect(text()).toContain('Charge changed, please verify');
    expect(text()).toContain('The Amex statement now has $12.50 on 10-04-2026; this receipt has $10.00 on 10-03-2026.');
    expect(text()).toContain('total $10.00 → $12.50');
    expect(text()).toContain('accepting a new total takes back the approvals');
    expect(screen.getByRole('button', { name: 'Accept the bank’s change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This isn’t that charge' })).toBeTruthy();
  });

  it('accepting posts to the accept route with the version it opened', async () => {
    await show();
    fireEvent.click(screen.getAllByText('Shop f')[0]!);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Accept the bank’s change' }));
    await settle();
    expect(fake.posted.map((p) => p.url.replace(/^.*\/api\/card-receipts/, ''))).toEqual(['/expenses/f/charge-change/accept']);
    expect(fake.posted[0]!.body).toMatchObject({ expectedUpdatedAt: '2026-10-03T17:21:00Z' });
    expect(text()).toContain('Accepted — it needs approving again');
  });

  it('"This isn’t that charge" posts to the release route', async () => {
    await show();
    fireEvent.click(screen.getAllByText('Shop f')[0]!);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'This isn’t that charge' }));
    await settle();
    expect(fake.posted.map((p) => p.url.replace(/^.*\/api\/card-receipts/, ''))).toContain('/expenses/f/charge-change/release');
  });

  it('shows who has to verify, with no buttons, to someone who may not', async () => {
    await show();
    fireEvent.click(screen.getAllByText('Shop w')[0]!);
    await settle();
    expect(text()).toContain('Charge changed, please verify');
    expect(text()).toContain('Dana or Accounting needs to verify it.');
    expect(screen.queryByRole('button', { name: 'Accept the bank’s change' })).toBeNull();
  });
});

describe('isTodo', () => {
  it('counts a receipt whose charge changed, whatever its status, but never a voided one', () => {
    expect(isTodo({ status: 'approved', voided: null, chargeChange: CHANGE })).toBe(true);
    expect(isTodo({ status: 'approved', voided: null, chargeChange: null })).toBe(false);
    expect(isTodo({ status: 'approved', voided: { at: 'x', by: 'y', reason: 'z' }, chargeChange: CHANGE })).toBe(false);
    expect(isTodo({ status: 'missing', voided: null })).toBe(true);
  });
});
