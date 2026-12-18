// @vitest-environment jsdom
// A link that names one receipt (a tapped push, an email button: ?receipt=<id>, 2026-12-17) opens that receipt over the page —
// from any month or list — says so when it isn't the person's to see, and leaves the address once it is closed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearCardsCache } from './components/CardsPanel';
import { clearStatementsCache } from './statements/StatementsPanel';
import { OPEN_SALES_TAB_EVENT } from '../../utils/salesTabEvent';

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const ACTIONS = { approve: 'accounting', sendBack: true, ask: true, withdrawAsk: false, answer: false, reopen: false, fillDetails: false, markNoReceipt: false };
const exp = (id: string, merchant: string, o: Record<string, unknown> = {}) => ({
  id, userId: 'u2', holderName: 'Dana Whitfield', cardId: 'c1', cardLabel: 'DANA41008', location: 'Kent', issuer: 'amex', date: '2026-10-03', merchant, cents: 1000,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '', lostReason: 'Lost it at the pump', status: 'waiting', approval: null, sentBack: null, voided: null,
  createdAt: '2026-10-03T17:21:00Z', updatedAt: '2026-10-03T17:21:00Z', history: [], mine: false, canDecide: true, actions: ACTIONS, chips: [], ...o
});
const LISTED = '0123456789abcdef01234567';
const ELSEWHERE = '1123456789abcdef01234567';
const HIDDEN = '2123456789abcdef01234567';
const LIST = [exp(LISTED, 'Listed Shell')];

const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const fetched: string[] = [];
const answer = (url: string) => {
  const u = String(url);
  const one = /\/expenses\/([0-9a-f]{24})$/.exec(u);
  if (one) {
    fetched.push(one[1]!);
    if (one[1] === LISTED) return ok({ expense: LIST[0] });
    return one[1] === ELSEWHERE ? ok({ expense: exp(ELSEWHERE, 'Shell From March', { date: '2026-03-04' }) }) : ok({ message: 'Expense not found.' }, 404);
  }
  if (/\/me$/.test(u)) return ok({ user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: { _id: 'c9', userId: 'u1', label: 'ANNC11111', issuer: 'amex', lastDigits: '11111', active: true }, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' });
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [] });
  if (/scope=waiting/.test(u)) return ok({ expenses: LIST });
  if (/scope=todo/.test(u)) return ok({ expenses: [] });
  if (/scope=all/.test(u)) return ok({ expenses: LIST });
  if (/\/audits/.test(u)) return ok({ audits: [] });
  return ok({});
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string) => answer(u), resetSessionExpiredGuard() {} }));
const { default: CardReceiptsPage } = await import('./CardReceiptsPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const PERMS = ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts'];
const show = async () => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions: PERMS }} />); await settle(); };
const at = (search: string) => window.history.replaceState({}, '', `/sales${search}`);
const text = () => document.body.textContent || '';
const closeDrawer = async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!); await settle(); };

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {}; fetched.length = 0;
});
afterEach(() => { cleanup(); at(''); });

describe('?receipt= on the Credit Card Receipts page', () => {
  it('opens a receipt that is on the page’s lists, and takes the receipt out of the address when it is closed', async () => {
    at(`?tab=card_receipts&receipt=${LISTED}`);
    await show();
    expect(text()).toContain('Listed Shell');
    expect(window.location.search).toContain(`receipt=${LISTED}`);
    await closeDrawer();
    expect(window.location.search).not.toContain('receipt=');
    expect(window.location.search).toContain('tab=card_receipts');
  });

  it('reads a receipt that is on none of the lists on its own (another month) and opens it', async () => {
    at(`?tab=card_receipts&receipt=${ELSEWHERE}`);
    await show();
    expect(fetched).toContain(ELSEWHERE);
    expect(text()).toContain('Shell From March');
  });

  it('says so, and drops the link, when the receipt is not the person’s to see', async () => {
    at(`?tab=card_receipts&receipt=${HIDDEN}`);
    await show();
    expect(text()).toContain('That receipt isn’t available to you.');
    expect(window.location.search).not.toContain('receipt=');
  });

  it('opens a receipt when a tapped push asks an already-open page to show one', async () => {
    at('?tab=card_receipts');
    await show();
    expect(text()).not.toContain('Shell From March');
    at(`?tab=card_receipts&receipt=${ELSEWHERE}`);
    await act(async () => { window.dispatchEvent(new CustomEvent(OPEN_SALES_TAB_EVENT, { detail: { tab: 'card_receipts' } })); });
    await settle();
    expect(text()).toContain('Shell From March');
  });

  it('ignores anything in ?receipt= that is not a receipt id', async () => {
    at('?tab=card_receipts&receipt=../../etc/passwd');
    await show();
    expect(fetched).toEqual([]);
    expect(text()).not.toContain('isn’t available');
  });
});
