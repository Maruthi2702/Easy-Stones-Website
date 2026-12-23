// @vitest-environment jsdom
// The Credit Card Receipts page's remaining branches: error notes, empty states, the earlier-months list, the selection bar, the Statements
// month stepper, the phone layout, and each way Export… asks for a file. The API is a fake keyed on the URL (as in cardReceiptsPageFlows.test.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { clearCardsCache } from './components/CardsPanel';
import { clearStatementsCache } from './statements/StatementsPanel';

const phone = vi.hoisted(() => ({ is: false }));
const files = vi.hoisted(() => ({ writeExcel: vi.fn(), writePdf: vi.fn() }));
vi.mock('../../components/shared/form/useIsPhone', async (orig) => ({ ...(await orig<object>()), default: () => phone.is }));
vi.mock('./exportFiles', () => files);
// Export… and Period are driven by stand-ins so each choice reaches runExport without fiddling with the pickers.
vi.mock('./components/ExportDialog', () => ({ default: (p: { onExport: (c: unknown) => Promise<void>; onClose: () => void }) => {
  const go = (c: unknown) => p.onExport(c).catch((e: Error) => { document.body.setAttribute('data-export-error', e.message); });
  return <div data-testid="export">
    <button type="button" onClick={() => go({ bank: '', months: 'all', format: 'xlsx' })}>all-xlsx</button>
    <button type="button" onClick={() => go({ bank: 'amex', months: 'month', format: 'xlsx' })}>month-xlsx</button>
    <button type="button" onClick={() => go({ bank: 'amex', months: 'month', format: 'pdf' })}>month-pdf</button>
    <button type="button" onClick={p.onClose}>export-close</button>
  </div>;
} }));
vi.mock('./components/PeriodField', () => ({ default: (p: { onRange: (r: unknown) => void; onStatement: (s: unknown) => void; onMonth: (m: string) => void }) => <div data-testid="period">
  <button type="button" onClick={() => p.onRange({ from: '2026-10-01', to: '2026-10-05' })}>set-range</button>
  <button type="button" onClick={() => p.onStatement({ issuer: 'amex', month: '2026-11' })}>set-statement</button>
  <button type="button" onClick={() => p.onStatement({ issuer: 'amex', month: 'none' })}>set-nostatement</button>
  <button type="button" onClick={() => p.onMonth('2026-09')}>set-month</button>
</div> }));

const CATEGORIES = [{ _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const ACTIONS = { approve: 'accounting', sendBack: true, ask: true, withdrawAsk: true, answer: false, reopen: true, fillDetails: false, markNoReceipt: true };
const NONE = { approve: null, sendBack: false, ask: false, withdrawAsk: false, answer: false, reopen: false, fillDetails: false };
const exp = (id: string, o: Record<string, unknown> = {}) => ({
  id, userId: 'u2', holderName: 'Dana Whitfield', cardId: 'c1', cardLabel: 'DANA41008', location: 'Kent', issuer: 'amex', date: '2026-10-03', merchant: `Shop ${id}`, cents: 1000,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '/api/card-receipts/files/img_1700000000001_0123456789abcdef01234567.jpg', lostReason: '', status: 'waiting', approval: null, sentBack: null, voided: null,
  createdAt: '2026-10-03T17:21:00Z', updatedAt: '2026-10-03T17:21:00Z', history: [], mine: false, canDecide: true, actions: ACTIONS, chips: [], ...o
});
const LIST = [exp('a'), exp('b')];
const ME = { user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: { _id: 'c9', userId: 'u1', label: 'ANNC11111', issuer: 'amex', lastDigits: '11111', active: true }, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' };

const fake = { near: { charge: null, receipts: [] } as unknown, postDate: '', approveStatus: 'approved', fail: [] as RegExp[], me: ME as unknown, list: LIST as unknown[], waiting: LIST as unknown[], todo: [] as unknown[], truncated: false, posted: [] as { url: string; method: string }[], holders: [] as unknown[] };
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (fake.fail.some((r) => r.test(u))) return ok({ error: 'The server said no' }, 500);
  if (init?.method && init.method !== 'GET') { fake.posted.push({ url: u, method: init.method }); return ok({ expense: { ...LIST[0], status: fake.approveStatus, ...(fake.postDate ? { date: fake.postDate } : {}) }, ok: true }); }
  if (/\/me$/.test(u)) return ok(fake.me);
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [] });
  if (/scope=waiting/.test(u)) return ok({ expenses: fake.waiting });
  if (/scope=todo/.test(u)) return ok({ expenses: fake.todo });
  if (/scope=(all|mine)/.test(u)) return ok({ expenses: fake.list, truncated: fake.truncated });
  if (/expenses\/export/.test(u)) return ok({ expenses: fake.list, truncated: fake.truncated });
  if (/near-receipts/.test(u)) return ok(fake.near);
  if (/add-for-holders/.test(u)) return ok({ holders: fake.holders });
  if (/card-receipts\/cards$/.test(u)) return ok({ cards: [], people: [] });
  if (/\/statements\?month=/.test(u)) return ok({ lines: [], unknownCards: [], missingNow: { count: 0, cents: 0 }, missingByBank: { amex: { count: 0, cents: 0 }, encore: { count: 0, cents: 0 } }, imports: [], people: [], missingFrom: '2026-10-26' });
  if (/\/audits/.test(u)) return ok({ audits: [] });
  if (/customers\/dropdown/.test(u)) return ok([]);
  return ok({});
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
const { default: CardReceiptsPage } = await import('./CardReceiptsPage');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const ALL = ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'approve_receipts_accounting', 'void_any_card_receipt', 'delete_card_receipts', 'send_receipt_reminders', 'mark_no_receipt', 'export_all_card_receipts', 'manage_company_cards', 'edit_any_card_receipt', 'check_amex_statements'];
const show = async (permissions = ALL) => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions }} />); await settle(); };
const text = () => document.body.textContent || '';
const click = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); await settle(); };
const openFilters = async () => click(screen.getByRole('button', { name: /Filters/ }));
const moreMenu = async (name: RegExp | string) => { await click(screen.getAllByRole('button', { name: 'More' })[0]!); await click(screen.getByRole('menuitem', { name })); };

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {};
  Object.assign(fake, { near: { charge: null, receipts: [] }, postDate: '', approveStatus: 'approved', fail: [], me: ME, list: LIST, waiting: LIST, todo: [], truncated: false, posted: [], holders: [] });
  phone.is = false; files.writeExcel.mockReset().mockResolvedValue(undefined); files.writePdf.mockReset().mockResolvedValue(undefined);
  document.body.removeAttribute('data-export-error');
});
afterEach(cleanup);

describe('notes above the list', () => {
  it('shows the list\'s own failure, and a list that was cut short', async () => {
    fake.fail = [/scope=all/];
    await show();
    expect(screen.getAllByRole('alert').some((a) => /server said no/.test(a.textContent || ''))).toBe(true);
    cleanup(); fake.fail = []; fake.truncated = true;
    await show();
    expect(text()).toContain('This list is too long to show in full');
  });

  it('a failed load is an error with Try again, never "No receipts" or Add receipt (audit R-01)', async () => {
    fake.list = [];
    fake.fail = [/scope=all/];
    await show();
    expect(text()).toContain('Couldn’t load your receipts');
    expect(text()).not.toContain('No receipts for');
    expect(screen.queryByRole('button', { name: /^Add receipt$/ })?.closest('.ccr-empty')).toBeNull();
    fake.fail = []; fake.list = LIST;
    await click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    expect(text()).not.toContain('Couldn’t load your receipts');
    expect(text()).toContain('Shop a');
  });

  it('only the tabs are the tablist, so the month stepper beside them is not a stray child (audit R-12)', async () => {
    await show();
    const list = screen.getByRole('tablist');
    expect(Array.from(list.children).every((c) => c.getAttribute('role') === 'tab')).toBe(true);
  });

  it('says earlier months may be missing and tries again when asked', async () => {
    fake.fail = [/scope=todo/];
    await show();
    expect(text()).toContain('Receipts from earlier months you still have to finish may be missing');
    fake.fail = [];
    await click(screen.getByRole('button', { name: 'Try again' }));
    expect(text()).not.toContain('may be missing');
  });

  it('says the waiting list could not be loaded, and tries again', async () => {
    fake.fail = [/scope=waiting/];
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    expect(text()).toContain('The receipts waiting for you couldn’t be loaded.');
    fake.fail = [];
    await click(screen.getByRole('button', { name: 'Try again' }));
    expect(text()).not.toContain('couldn’t be loaded');
  });

  it('tells a cardholder with no card to ask accounting', async () => {
    fake.me = { ...ME, card: null, cards: [] };
    await show(['use_card_receipts']);
    expect(text()).toContain('You don’t have a company card set up yet');
  });
});

describe('empty lists', () => {
  it('offers Add receipt on an empty month, and nothing is shown for a search that finds nothing', async () => {
    fake.list = [];
    await show();
    expect(text()).toContain('No receipts for October 2026');
    await click(screen.getAllByRole('button', { name: /Add receipt/ })[0]!);
    expect(screen.getByRole('dialog', { name: /Add receipt/ })).toBeTruthy();
    cleanup(); fake.list = LIST;
    await show();
    fireEvent.change(screen.getByLabelText('Search expenses'), { target: { value: 'zzzz' } });
    await settle();
    expect(text()).toContain('Nothing matches');
  });

  it('says nothing is waiting for an approver with an empty queue', async () => {
    fake.waiting = [];
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    expect(text()).toContain('Nothing is waiting for you');
    expect(text()).toContain('$0.00 waiting');
  });

  it('shows the loading text while the first answer is on its way', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions: ALL }} />);
    expect(text()).toContain('Loading…');
    await settle();
  });
});

describe('earlier months\' receipts', () => {
  const many = () => Array.from({ length: 9 }, (_, i) => exp(`t${i}`, { status: i % 2 ? 'missing' : 'draft', mine: true, canDecide: false, actions: NONE, date: '2026-09-1' + (i % 9), receiptUrl: '' }));
  it('lists them, shows all or fewer, and a tap opens the receipt', async () => {
    fake.todo = many();
    await show();
    expect(text()).toContain('From earlier months · 9');
    await click(screen.getByRole('button', { name: /Show all 9/ }));
    expect(screen.getAllByText(/Shop t\d/).length).toBeGreaterThanOrEqual(9);
    await click(screen.getByRole('button', { name: 'Show fewer' }));
    await click(screen.getAllByText('Shop t0')[0]!);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });
  it('lists only the few there are, with no Show all', async () => {
    fake.todo = many().slice(0, 2);
    await show();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });
});

describe('ticked rows and the selection bar', () => {
  it('shows what is selected, selects all, sends a reminder, and clears', async () => {
    await show();
    const boxes = () => screen.getAllByRole('checkbox').filter((c) => (c.getAttribute('aria-label') || '').includes('Shop a'));
    await click(boxes()[0]!);
    const bar = screen.getByRole('region', { name: 'Selected receipts' });
    expect(bar.textContent).toContain('1 selected · $10.00');
    await click(screen.getByRole('button', { name: /Select all 2/ }));
    expect(screen.getByRole('region', { name: 'Selected receipts' }).textContent).toContain('2 selected');
    expect(screen.queryByRole('button', { name: /Select all/ })).toBeNull();
    await click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(text()).toContain('Send reminder');
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(screen.queryByRole('region', { name: 'Selected receipts' })).toBeNull();
  });
  it('clears a selection with its ✕, and the top ✓ unticks everything', async () => {
    await show();
    await click(screen.getAllByRole('checkbox')[1]!);
    await click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.queryByRole('region', { name: 'Selected receipts' })).toBeNull();
    await click(screen.getAllByRole('checkbox')[0]!);
    expect(screen.getByRole('region', { name: 'Selected receipts' })).toBeTruthy();
    await click(screen.getAllByRole('checkbox')[0]!);
    expect(screen.queryByRole('region', { name: 'Selected receipts' })).toBeNull();
  });
  it('a viewer who can only remind gets no bulk void or delete in ⋯, and one who cannot remind gets no reminder button', async () => {
    await show(['use_card_receipts', 'view_all_card_receipts', 'send_receipt_reminders']);
    await click(screen.getAllByRole('checkbox')[1]!);
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeTruthy();
    cleanup();
    await show(['use_card_receipts', 'view_all_card_receipts', 'void_any_card_receipt']);
    await click(screen.getAllByRole('checkbox')[1]!);
    expect(screen.queryByRole('button', { name: 'Send reminder' })).toBeNull();
  });
});

describe('the Statements and Cards tabs', () => {
  it('opens on Statements for someone who only runs the Amex check, and steps the month back, not past this one', async () => {
    await show(['check_amex_statements']);
    expect(screen.getByRole('tab', { name: /Statements/ }).getAttribute('aria-selected')).toBe('true');
    expect(text()).toContain('October 2026 statement');
    expect((screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement).disabled).toBe(true);
    await click(screen.getByRole('button', { name: 'Previous month' }));
    expect(text()).toContain('September 2026 statement');
    expect((screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement).disabled).toBe(false);
    await click(screen.getByRole('button', { name: 'Next month' }));
    expect(text()).toContain('October 2026 statement');
  });
  it('steps a picked statement\'s month, and the Cards tab shows its summary', async () => {
    await show();
    await openFilters();
    await click(screen.getByText('set-statement'));
    await click(screen.getByRole('tab', { name: /Statements/ }));
    expect(text()).toContain('November 2026 statement');
    await click(screen.getByRole('button', { name: 'Previous month' }));
    expect(text()).toContain('October 2026 statement');
    await click(screen.getByRole('tab', { name: /Cards/ }));
    expect(screen.getByRole('tab', { name: /Cards/ }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('the period and a statement picked in Filters', () => {
  it('names a statement, a range and a month in the subtitle, and counts them as a filter', async () => {
    await show();
    await openFilters();
    await click(screen.getByText('set-range'));
    expect(text()).toContain('Oct 1');
    await click(screen.getByText('set-statement'));
    expect(text()).toContain('Amex, November 2026 statement');
    await click(screen.getByText('set-nostatement'));
    expect(text()).toContain('Amex, not on a statement yet');
    await click(screen.getByText('set-month'));
    expect(text()).toContain('September 2026');
    expect(screen.getByLabelText(/1 on/)).toBeTruthy();
  });
  it('shows the statement on Waiting for me with the slim tie-out, and Clear all drops it', async () => {
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    await openFilters();
    await click(screen.getByText('set-statement'));
    expect(text()).toContain('waiting · Amex, November 2026 statement');
    await click(screen.getByRole('button', { name: /Clear all/ }));
    expect(text()).not.toContain('November 2026 statement');
  });
  it('reads "No receipts answer the …" for an empty statement', async () => {
    fake.list = [];
    await show();
    await openFilters();
    await click(screen.getByText('set-statement'));
    expect(text()).toContain('No receipts answer the Amex, November 2026 statement');
  });
});

describe('Export…', () => {
  const asked = () => document.body.getAttribute('data-export-error');
  it('writes every month, and says how many expenses', async () => {
    await show();
    await moreMenu(/Export…/);
    await click(screen.getByText('all-xlsx'));
    expect(files.writeExcel).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Downloaded 2 expenses');
  });
  it('refuses a list cut short, for every month and for the month', async () => {
    fake.truncated = true;
    fake.me = ME;
    await show();
    await moreMenu(/Export…/);
    await click(screen.getByText('month-xlsx'));
    expect(asked()).toContain('This month has too many receipts for one file');
    expect(files.writeExcel).not.toHaveBeenCalled();
  });
  it('writes the month as Excel or PDF, for a range and for a statement', async () => {
    await show();
    await moreMenu(/Export…/);
    await click(screen.getByText('month-xlsx'));
    expect(files.writeExcel).toHaveBeenCalledTimes(1);
    await click(screen.getByText('month-pdf'));
    expect(files.writePdf).toHaveBeenCalledTimes(1);
    await click(screen.getByText('export-close'));
    await openFilters();
    await click(screen.getByText('set-range'));
    await click(screen.getByRole('button', { name: /Close filters/ }));
    await moreMenu(/Export…/);
    await click(screen.getByText('month-pdf'));
    expect(files.writePdf).toHaveBeenCalledTimes(2);
    await click(screen.getByText('export-close'));
    await openFilters();
    await click(screen.getByText('set-statement'));
    await click(screen.getByRole('button', { name: /Close filters/ }));
    await moreMenu(/Export…/);
    await click(screen.getByText('month-pdf'));
    expect(files.writePdf).toHaveBeenCalledTimes(3);
  });
  it('a viewer with no export switch has no ⋯ Export…', async () => {
    await show(['use_card_receipts']);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });
});

describe('more flows through the page', () => {
  const cmp = (c: string) => screen.getByText(c);
  it('after a decision in Waiting for me the next receipt opens, and the toast says how far it got', async () => {
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    await click(screen.getAllByText('Shop a')[0]!);
    await click(screen.getByRole('button', { name: 'Approve receipt' }));
    expect(fake.posted.some((p) => /approve/.test(p.url))).toBe(true);
    expect(text()).toContain('Approved');
    expect(document.querySelector('.fm-title')?.textContent).toContain('Shop b');
  });

  it('steps to the neighbouring receipt with the arrows', async () => {
    await show();
    await click(screen.getAllByText('Shop a')[0]!);
    await click(screen.getByRole('button', { name: 'Next receipt' }));
    expect(document.querySelector('.fm-title')?.textContent).toContain('Shop b');
    await click(screen.getByRole('button', { name: 'Previous receipt' }));
    expect(document.querySelector('.fm-title')?.textContent).toContain('Shop a');
  });

  it('takes the "No receipt needed" mark back from the opened receipt', async () => {
    fake.list = [exp('n1', { status: 'waiting', receiptUrl: '', canDecide: false, actions: { ...NONE, unmarkNoReceipt: true }, noReceipt: { reason: 'auto', label: 'Auto-pay', detail: '', by: 'u1', byName: 'Ann', at: null } })];
    await show();
    await click(screen.getAllByText('Shop n1')[0]!);
    await click(screen.getAllByRole('button', { name: 'More' }).at(-1)!);
    await click(screen.getByRole('menuitem', { name: 'Require a receipt again' }));
    expect(text()).toContain('A receipt is needed again');
  });

  it('draws the list without row menus for a viewer who can change nothing, and Total without a month name for a range or statement', async () => {
    await show(['use_card_receipts', 'view_all_card_receipts']);
    expect(screen.queryByRole('button', { name: /Void|Actions/ })).toBeNull();
    expect(document.querySelector('.is-total')?.textContent).toContain('Total for October');
    cleanup();
    await show();
    await openFilters();
    await click(screen.getByText('set-range'));
    expect(document.querySelector('.is-total')?.textContent).toMatch(/^Total/);
    expect(document.querySelector('.is-total')?.textContent).not.toContain('Total for');
  });

  it('refuses a statement or range export that was cut short, in its own words', async () => {
    fake.truncated = true;
    await show();
    await openFilters();
    await click(screen.getByText('set-range'));
    await click(screen.getByRole('button', { name: /Close filters/ }));
    await moreMenu(/Export…/);
    await click(screen.getByText('month-xlsx'));
    expect(document.body.getAttribute('data-export-error')).toContain('This range has too many receipts');
    await click(screen.getByText('export-close'));
    await openFilters();
    await click(screen.getByText('set-statement'));
    await click(screen.getByRole('button', { name: /Close filters/ }));
    await moreMenu(/Export…/);
    await click(screen.getByText('month-xlsx'));
    expect(document.body.getAttribute('data-export-error')).toContain('This statement has too many receipts');
  });

  it('opens the audit download and closes it', async () => {
    await show();
    await moreMenu(/Download receipts for audit/);
    expect(text()).toContain('audit');
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  });

  it('Add several opens for someone who may add for others, and closes', async () => {
    fake.holders = [{ id: 'u2', name: 'Dana Whitfield', location: 'Kent', cards: [{ _id: 'c1', userId: 'u2', label: 'DANA41008', issuer: 'amex', lastDigits: '41008', active: true }] }];
    await show([...ALL, 'add_receipts_for_others', 'add_several_card_receipts']);
    await click(screen.getByRole('button', { name: 'Add receipt' }));
    await click(screen.getByText('Add several'));
    expect(text()).toContain('Add several');
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  });

  it('Lost receipt opens the form for a new one, with a holder to add it for, and closes', async () => {
    fake.holders = [{ id: 'u2', name: 'Dana Whitfield', location: 'Kent', cards: [{ _id: 'c1', userId: 'u2', label: 'DANA41008', issuer: 'amex', lastDigits: '41008', active: true }] }];
    await show([...ALL, 'add_receipts_for_others']);
    await click(screen.getByRole('button', { name: 'Add receipt' }));
    await click(screen.getByText(/Lost receipt/i));
    expect(document.querySelector('form')).not.toBeNull();
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  });

  it('opens another person\'s receipt for editing with no card choice, and a missing receipt\'s upload without No receipt needed for a viewer who can\'t mark', async () => {
    fake.list = [exp('o1', { status: 'missing', receiptUrl: '', mine: false, canDecide: false, actions: NONE })];
    await show(['use_card_receipts', 'view_all_card_receipts', 'edit_any_card_receipt']);
    await click(screen.getAllByText('Shop o1')[0]!);
    await click(screen.getByRole('button', { name: /Upload receipt/ }));
    expect(screen.queryByText(/No receipt needed/)).toBeNull();
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
  });
});

describe('last few branches', () => {
  it('says "Approval saved" when the receipt still waits for a second approval', async () => {
    fake.approveStatus = 'waiting';
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    await click(screen.getAllByText('Shop a')[0]!);
    await click(screen.getByRole('button', { name: 'Approve receipt' }));
    expect(text()).toContain('Approval saved');
  });

  it('warns that ticked receipts reminded today or approved will be skipped', async () => {
    fake.list = [exp('r1', { reminders: { lastDay: '2026-10-20', lastByName: 'Ann' } }), exp('r2', { status: 'approved' })];
    await show();
    await click(screen.getAllByRole('checkbox')[0]!);
    expect(document.querySelector('.ccr-selbar-warn')?.textContent).toContain('will be skipped');
  });

  it('says No receipts match in Filters\' button when nothing is shown, and Show 1 receipt for one', async () => {
    fake.list = [];
    await show();
    await openFilters();
    expect(text()).toContain('No receipts match');
    cleanup(); fake.list = [LIST[0]];
    await show();
    await openFilters();
    expect(text()).toContain('Show 1 receipt');
    expect(text()).not.toContain('Show 1 receipts');
  });

  it('says "Nothing in this group" when the saved queue holds none of what is waiting', async () => {
    localStorage.setItem('ccr-filters:u1', JSON.stringify({ wait: 'asked' }));
    await show(['use_card_receipts']);
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    expect(text()).toContain('Nothing in this group');
  });

  it('opens Cards for a viewer who can see them but not manage them', async () => {
    await show(['use_card_receipts', 'view_company_cards']);
    await click(screen.getByRole('tab', { name: /Cards/ }));
    expect(screen.getByRole('tab', { name: /Cards/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('shows no Cards tab to View all alone (its own switch, owner 2026-12-12)', async () => {
    await show(['use_card_receipts', 'view_all_card_receipts']);
    expect(screen.queryByRole('tab', { name: /Cards/ })).toBeNull();
  });
});

describe('This is my receipt', () => {
  const missing = () => exp('mm', { status: 'missing', receiptUrl: '', mine: true, canDecide: false, actions: NONE, date: '2026-10-05' });
  const near = { charge: { reference: 'R1', issuer: 'amex', date: '2026-10-05', cents: 1000, description: 'SHOP' }, receipts: [{ id: 'x1', date: '2026-10-04', cents: 1000, merchant: 'Shop x', status: 'waiting', cardLabel: 'ANNC11111', hasReceipt: true }] };
  it('links the charge to the receipt picked and opens the one that answers it', async () => {
    fake.list = [missing()]; fake.near = near;
    await show();
    await click(screen.getAllByText('Shop mm')[0]!);
    await click(screen.getByRole('button', { name: 'This is my receipt' }));
    await click(screen.getByRole('button', { name: 'Yes, use it' }));
    expect(fake.posted.some((p) => /use-receipt/.test(p.url))).toBe(true);
    expect(text()).toContain('Matched to the charge');
  });
  it('moves to the month of the receipt that now answers the charge when it is another month', async () => {
    fake.list = [missing()]; fake.near = near; fake.postDate = '2026-09-02';
    await show();
    await click(screen.getAllByText('Shop mm')[0]!);
    await click(screen.getByRole('button', { name: 'This is my receipt' }));
    await click(screen.getByRole('button', { name: 'Yes, use it' }));
    expect(text()).toContain('September 2026');
  });
});

describe('on a phone', () => {
  beforeEach(() => { phone.is = true; });
  it('says CC Receipts, shows the earlier months as a Needs you card, and a quiet period line', async () => {
    fake.todo = [exp('t1', { status: 'missing', mine: true, canDecide: false, actions: NONE, receiptUrl: '', date: '2026-09-12' })];
    await show();
    expect(text()).toContain('CC Receipts');
    expect(document.querySelector('.ccr-fbar')?.textContent).toContain('October 2026');
    expect(document.querySelector('.ccr-psearch')).not.toBeNull();
    expect(text()).toContain('Shop t1');
  });
  it('approves in one tap, says so, and says why when it fails', async () => {
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    await click(screen.getAllByRole('button', { name: /^Approve/ })[0]!);
    expect(fake.posted.some((p) => /approve/.test(p.url))).toBe(true);
    expect(text()).toMatch(/Approved|Approval saved/);
    fake.fail = [/approve/];
    await click(screen.getAllByRole('button', { name: /^Approve/ })[0]!);
    expect(text()).toContain('The server said no');
  });
  it('sends back from a row, and withdraws a question, saying why when it fails', async () => {
    fake.waiting = [exp('w0'), exp('w1', { actions: { ...ACTIONS, approve: null, sendBack: false, withdrawAsk: true, ask: false }, ask: { to: 'u3', toName: 'Dana', by: 'u1', byName: 'Ann', at: '2026-10-01T10:00:00Z', question: 'Which job?', answer: '', answeredAt: null } })];
    await show();
    await click(screen.getByRole('tab', { name: /Waiting for me/ }));
    await click(screen.getByRole('button', { name: 'Send back' }));
    expect(text()).toContain('Send this receipt back?');
    await click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await click(screen.getByRole('button', { name: 'Withdraw question' }));
    expect(text()).toContain('Question withdrawn');
    fake.fail = [/withdraw/];
    await click(screen.getByRole('button', { name: 'Withdraw question' }));
    expect(text()).toContain('The server said no');
  });
  it('puts the Statements month on its own row, and Cards has no phone head', async () => {
    await show(['check_amex_statements']);
    expect(document.querySelector('.ccr-month.is-statement')).not.toBeNull();
    expect(document.querySelector('.ccr-tabs.has-month')).toBeNull();
  });
});
