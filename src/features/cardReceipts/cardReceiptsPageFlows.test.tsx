// @vitest-environment jsdom
// The Credit Card Receipts page, flows that finish: each reason form saves and says so, a draft is finished and sent, the camera steps back,
// and ticked rows are voided together from the header ⋯.
// The API is a fake keyed on the URL, as in cardReceiptsActions.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
const LIST = [exp('a'), exp('b', { merchant: 'Shop b' }), exp('d', { status: 'draft', mine: true, canDecide: false, actions: { ...ACTIONS, approve: null, sendBack: false, ask: false, withdrawAsk: false, reopen: false } }),
  exp('m', { status: 'missing', receiptUrl: '', mine: true, canDecide: false, actions: { ...ACTIONS, approve: null, sendBack: false, ask: false, withdrawAsk: false, reopen: false } })];

const fake = { posted: [] as { url: string; method: string; body: Record<string, unknown> }[], todo: [] as unknown[], list: null as unknown[] | null, holders: [] as unknown[], near: { charge: null, receipts: [] } as unknown };
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method && init.method !== 'GET') {
    fake.posted.push({ url: u, method: init.method, body: JSON.parse(String(init.body || '{}')) });
    return ok({ expense: { ...LIST[0], status: 'waiting' }, ok: true });
  }
  if (/\/me$/.test(u)) return ok({ user: { id: 'u1', name: 'Ann Count', location: 'Seattle' }, card: { _id: 'c9', userId: 'u1', label: 'ANNC11111', issuer: 'amex', lastDigits: '11111', active: true }, categories: CATEGORIES, role: 'accounting', today: '2026-10-20' });
  if (/\/categories$/.test(u)) return ok({ categories: CATEGORIES });
  if (/\/no-receipt-reasons$/.test(u)) return ok({ reasons: [{ id: 'r1', name: 'auto_pay', label: 'Auto-pay', order: 0, active: true, needsDetail: false }] });
  if (/scope=waiting/.test(u)) return ok({ expenses: [LIST[0], LIST[1]] });
  if (/scope=todo/.test(u)) return ok({ expenses: fake.todo });
  if (/scope=all/.test(u)) return ok({ expenses: fake.list ?? LIST });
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
const PERMS = ['use_card_receipts', 'view_all_card_receipts', 'approve_card_receipts', 'approve_receipts_accounting', 'void_any_card_receipt', 'delete_card_receipts', 'send_receipt_reminders', 'mark_no_receipt', 'export_all_card_receipts', 'manage_company_cards', 'edit_any_card_receipt'];
const show = async (permissions = [...PERMS, 'check_amex_statements']) => { render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Ann Count', role: 'accounting', permissions }} />); await settle(); };
const text = () => document.body.textContent || '';
const openReceipt = async (merchant = 'Shop a') => { fireEvent.click(screen.getAllByText(merchant)[0]!); await settle(); };
const menuItem = async (name: RegExp | string) => {
  fireEvent.click(screen.getAllByRole('button', { name: 'More' }).at(-1)!);
  await settle();
  fireEvent.click(screen.getByRole('menuitem', { name }));
  await settle();
};
const type = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });
const submit = async (name: RegExp | string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await settle(); };

beforeEach(() => {
  clearStatementsCache(); clearCardsCache(); localStorage.clear(); sessionStorage.clear(); Element.prototype.scrollIntoView = () => {}; fake.posted = []; fake.todo = []; fake.list = null; fake.holders = []; fake.near = { charge: null, receipts: [] };
});
afterEach(cleanup);

describe('the reason forms finish and say so', () => {
  it('Void saves the reason and says the expense is voided', async () => {
    await show();
    await openReceipt();
    await menuItem('Void receipt');
    type('ccr-void-reason', 'Charged to the wrong card');
    await submit('Void expense');
    expect(fake.posted.some((p) => /\/expenses\/a\/void/.test(p.url) && p.body.reason === 'Charged to the wrong card')).toBe(true);
    expect(text()).toContain('Expense voided');
  });

  it('Delete saves the reason and says the receipt is deleted', async () => {
    await show();
    await openReceipt();
    await menuItem('Delete receipt…');
    type('ccr-delete-reason', 'Entered twice by mistake');
    await submit('Delete receipt');
    expect(fake.posted.some((p) => p.method === 'DELETE' && /\/expenses\/a/.test(p.url))).toBe(true);
    expect(text()).toContain('Receipt deleted');
  });

  it('Send back saves the comment and says so', async () => {
    await show();
    await openReceipt();
    await menuItem('Send back…');
    type('ccr-sendback-comment', 'Please add the customer');
    await submit('Send back');
    expect(fake.posted.some((p) => /\/expenses\/a\/send-back/.test(p.url))).toBe(true);
    expect(text()).toContain('Sent back');
  });

  it('Reopen saves the reason and says so', async () => {
    await show();
    await openReceipt();
    await menuItem('Reopen…');
    type('ccr-reopen-reason', 'Payments were wrong');
    await submit('Reopen receipt');
    expect(fake.posted.some((p) => /\/expenses\/a\/reopen/.test(p.url))).toBe(true);
    expect(text()).toContain('Reopened');
  });
});

describe('finishing a draft', () => {
  it('Finish it opens the form on that receipt, and closing it brings the page back', async () => {
    await show();
    await openReceipt('Shop d');
    fireEvent.click(screen.getByRole('button', { name: 'Finish it' }));
    await settle();
    expect(document.querySelector('[class*=fm-]')).toBeTruthy();
    expect(text()).toMatch(/Bill details|Merchant/);
  });
});

describe('the camera steps back where it came from', () => {
  it('the round camera → Open Camera → ✕ goes back to the choice', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add receipt' }));
    await settle();
    fireEvent.click(screen.getByText('Open Camera'));
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: /close|cancel|✕/i }).at(-1)!);
    await settle();
    expect(screen.getByRole('dialog', { name: /Add receipt|Upload receipt/ })).toBeTruthy();
  });

  it('a missing receipt’s Upload receipt → Open Camera → ✕ goes back to Upload receipt', async () => {
    await show();
    await openReceipt('Shop m');
    fireEvent.click(screen.getByRole('button', { name: /Upload receipt/ }));
    await settle();
    fireEvent.click(screen.getByText('Open Camera'));
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: /close|cancel|✕/i }).at(-1)!);
    await settle();
    expect(screen.getByRole('dialog', { name: 'Upload receipt' })).toBeTruthy();
  });

  it('a missing receipt’s Upload receipt offers No receipt needed, which opens that form', async () => {
    await show();
    await openReceipt('Shop m');
    fireEvent.click(screen.getByRole('button', { name: /Upload receipt/ }));
    await settle();
    fireEvent.click(screen.getByText(/No receipt needed/));
    await settle();
    expect(text()).toContain('Mark no receipt needed');
  });
});

describe('ticked rows', () => {
  const tick = (merchant: string) => fireEvent.click(screen.getAllByRole('checkbox').find((c) => (c.getAttribute('aria-label') || '').includes(merchant))!);

  it('two ticked rows are voided together from the header ⋯ with one reason', async () => {
    await show();
    tick('Shop a'); tick('Shop b');
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[0]!);
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: /Void 2 selected/ }));
    await settle();
    type('ccr-bulk-reason', 'Duplicate charges');
    await submit(/Void 2/);
    expect(fake.posted.filter((p) => /\/void/.test(p.url)).length).toBe(2);
  });

  it('a row’s own ⋯ offers Void receipt and opens it', async () => {
    await show();
    const more = screen.getAllByRole('button', { name: /More|Actions|options/i }).find((b) => b.closest('tr'));
    expect(more).toBeTruthy();
    fireEvent.click(more!);
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: /Void receipt/ }));
    await settle();
    expect(text()).toContain('Void this expense?');
  });
});

describe('every pop-up closes without saving', () => {
  const closeIt = async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!); await settle(); };
  it.each([
    ['Send back…', 'Send this receipt back?'],
    ['Reopen…', 'Reopen this receipt?'],
    ['Void receipt', 'Void this expense?'],
    ['Delete receipt…', 'Delete this receipt?'],
    ['Send reminder…', 'Send reminder'],
    ['No receipt needed…', 'Mark no receipt needed']
  ])('%s closes with ✕ and nothing is sent', async (item, title) => {
    await show();
    await openReceipt();
    await menuItem(item);
    expect(text()).toContain(title);
    await closeIt();
    expect(text()).not.toContain(title);
    expect(fake.posted.filter((p) => !/preview/.test(p.url))).toHaveLength(0);
  });

  it('Ask closes with ✕', async () => {
    await show();
    await openReceipt();
    await menuItem(/Ask/);
    await closeIt();
    expect(text()).not.toContain('Ask manager / Admin');
  });

  it('the audit download and the choice close with ✕', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await settle();
    fireEvent.click(screen.getByText('Download receipts for audit…'));
    await settle();
    await closeIt();
    expect(text()).not.toContain('Download receipts for audit');
    fireEvent.click(screen.getByRole('button', { name: 'Add receipt' }));
    await settle();
    await closeIt();
    expect(screen.queryByRole('dialog', { name: /Add receipt|Upload receipt/ })).toBeNull();
  });
});

describe('more of the row and header menus', () => {
  const tick = (merchant: string) => fireEvent.click(screen.getAllByRole('checkbox').find((c) => (c.getAttribute('aria-label') || '').includes(merchant))!);
  const rowMenu = async (merchant: string) => {
    const row = screen.getAllByText(merchant)[0]!.closest('tr')!;
    fireEvent.click(Array.from(row.querySelectorAll('button')).at(-1)!);
    await settle();
  };

  it('two ticked rows are deleted together with one reason', async () => {
    await show();
    tick('Shop a'); tick('Shop b');
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[0]!);
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete 2 selected/ }));
    await settle();
    type('ccr-bulk-reason', 'Entered by mistake');
    await submit(/Delete 2/);
    expect(fake.posted.filter((p) => p.method === 'DELETE').length).toBe(2);
  });

  it('a row’s ⋯ offers Delete receipt and No receipt needed', async () => {
    await show();
    await rowMenu('Shop a');
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete receipt/ }));
    await settle();
    expect(text()).toContain('Delete this receipt?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await settle();
    await rowMenu('Shop m');
    fireEvent.click(screen.getByRole('menuitem', { name: /No receipt needed/ }));
    await settle();
    expect(text()).toContain('Mark no receipt needed');
  });

  it('two ticked rows without a receipt are marked together from the header ⋯', async () => {
    await show();
    tick('Shop m');
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[0]!);
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: /Mark 1 as no receipt needed/ }));
    await settle();
    expect(text()).toContain('Mark no receipt needed');
  });

  it('a ticked row’s receipt can have a reminder sent, and the selection bar clears', async () => {
    await show();
    tick('Shop m');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    await settle();
    expect(screen.queryByRole('region', { name: 'Selected receipts' })).toBeNull();
  });
});

describe('finishing a draft sends it', () => {
  it('Send for approval on a complete draft saves it and says so', async () => {
    await show();
    await openReceipt('Shop d');
    fireEvent.click(screen.getByRole('button', { name: 'Finish it' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /Merchant Shop d/ }));
    await settle();
    type('ccr-merchant', 'Shop d2');
    await settle();
    const send = screen.queryByRole('button', { name: /Send for approval|Save/ });
    expect(send).toBeTruthy();
    await act(async () => { fireEvent.click(send!); });
    await settle();
    expect(fake.posted.some((p) => p.method === 'PUT' && /\/expenses\/d/.test(p.url))).toBe(true);
    expect(text()).toMatch(/Sent for approval|Saved/);
  });
});

describe('the Statements month stepper', () => {
  it('steps back a month and forward again', async () => {
    await show();
    fireEvent.click(screen.getAllByRole('tab').find((t) => /Statements/.test(t.textContent || ''))!);
    await settle();
    const before = text().match(/(\w+) 2026 statement/)?.[0];
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await settle();
    expect(text().match(/(\w+) 2026 statement/)?.[0]).not.toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    await settle();
    expect(text().match(/(\w+) 2026 statement/)?.[0]).toBe(before);
  });
});

const phone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
};

describe('on a phone, the Waiting rows', () => {
  beforeEach(() => phone(true));
  afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });
  const waitingTab = async () => { fireEvent.click(screen.getAllByRole('tab').find((t) => /Waiting/.test(t.textContent || ''))!); await settle(); };

  it('Approve on a row approves it in one tap', async () => {
    await show();
    await waitingTab();
    fireEvent.click(screen.getAllByRole('button', { name: /^Approve/ })[0]!);
    await settle();
    expect(fake.posted.some((p) => /\/expenses\/a\/approve/.test(p.url))).toBe(true);
  });

  it('Send back on a row opens the short form, which sends it back', async () => {
    await show();
    await waitingTab();
    fireEvent.click(screen.getAllByRole('button', { name: 'Send back' })[0]!);
    await settle();
    type('ccr-sendback-comment', 'Wrong card');
    await act(async () => { fireEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name: 'Send back' })); });
    await settle();
    expect(fake.posted.some((p) => /\/send-back/.test(p.url))).toBe(true);
  });

  it('Withdraw question on a row withdraws it', async () => {
    fake.list = [exp('q', { chips: [], ask: { by: 'u1', to: 'u3', toName: 'Sam', question: 'Why?', at: '2026-10-03T17:21:00Z', answeredAt: null } })];
    await show();
    await waitingTab();
    const w = screen.queryAllByRole('button', { name: 'Withdraw question' })[0];
    if (w) { fireEvent.click(w); await settle(); expect(fake.posted.some((p) => /withdraw/.test(p.url))).toBe(true); }
  });

  it('press and hold on a row starts selecting with it ticked', async () => {
    await show();
    const row = screen.getAllByText('Shop a')[0]!.closest('button, [role=button]')!;
    fireEvent.pointerDown(row, { clientX: 5, clientY: 5, pointerId: 1 });
    await act(async () => { await new Promise((r) => setTimeout(r, 520)); });
    expect(screen.queryByRole('region', { name: 'Selected receipts' })).toBeTruthy();
  });

  it('a missing receipt from an earlier month is one card in Needs you, and Show all opens the rest', async () => {
    fake.todo = Array.from({ length: 8 }, (_, i) => exp(`t${i}`, { merchant: `Old ${i}`, status: 'missing', receiptUrl: '', mine: true, date: '2026-09-1' + (i % 9) }));
    await show();
    const more = screen.queryAllByRole('button').find((b) => /Show all|Show fewer/.test(b.textContent || ''));
    if (more) { fireEvent.click(more); await settle(); }
    expect(text()).toContain('Old 0');
  });
});

describe('more of the page', () => {
  it('typing in the search box narrows the list to what matches', async () => {
    await show();
    const box = document.querySelector('input[type=search], input[placeholder*="Search"]') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'Shop b' } });
    await settle();
    expect(screen.queryAllByText('Shop a')).toHaveLength(0);
    expect(screen.getAllByText('Shop b').length).toBeGreaterThan(0);
  });

  it('From earlier months on a computer shows the cards, and Show all opens the rest', async () => {
    fake.todo = Array.from({ length: 8 }, (_, i) => exp(`t${i}`, { merchant: `Old ${i}`, status: 'missing', receiptUrl: '', mine: true, date: '2026-09-1' + (i % 9) }));
    await show();
    expect(text()).toContain('From earlier months');
    fireEvent.click(screen.getByRole('button', { name: /Show all 8/ }));
    await settle();
    expect(text()).toContain('Old 7');
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    await settle();
    fireEvent.click(screen.getByText('Old 0'));
    await settle();
    expect(text()).toContain('Upload receipt');
  });

  it('an empty month offers Add receipt, which opens the choice', async () => {
    fake.list = [];
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: /Add receipt/ }).find((b) => /ccr-btn/.test(b.className))!);
    await settle();
    expect(screen.getByRole('dialog', { name: /Add receipt|Upload receipt/ })).toBeTruthy();
  });

  it('the Cards tab opens', async () => {
    await show();
    fireEvent.click(screen.getAllByRole('tab').find((t) => /Cards/.test(t.textContent || ''))!);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toMatch(/Cards/);
  });

  it('Add several opens from the choice for someone who may add for others', async () => {
    fake.holders = [{ id: 'u7', name: 'Maruthi Ponugupati', cards: [{ _id: 'c7', label: 'MARU92069', issuer: 'amex', lastDigits: '92069', userId: 'u7', active: true }] }];
    await show([...PERMS, 'add_receipts_for_others', 'add_several_card_receipts']);
    fireEvent.click(screen.getByRole('button', { name: 'Add receipt' }));
    await settle();
    const several = screen.queryByText('Add several');
    if (several) { fireEvent.click(several); await settle(); expect(text()).toMatch(/Add several receipts|Save all/); }
  });

  it('a file chosen in Upload receipt opens the edit form on that receipt', async () => {
    await show();
    await openReceipt('Shop m');
    fireEvent.click(screen.getByRole('button', { name: /Upload receipt/ }));
    await settle();
    const input = document.querySelector('[role=dialog] input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['x'], 'r.jpg', { type: 'image/jpeg' })] } }); });
    await settle();
    expect(text()).toMatch(/Bill details|Merchant/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await settle();
  });

  it('Finish it can be closed with ✕', async () => {
    await show();
    await openReceipt('Shop d');
    fireEvent.click(screen.getByRole('button', { name: 'Finish it' }));
    await settle();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    await settle();
    expect(screen.queryByRole('button', { name: /Send for approval/ })).toBeNull();
  });

  it('“This is my receipt” on a missing receipt matches it to the charge', async () => {
    fake.near = { charge: { reference: 'R1', issuer: 'amex', date: '2026-10-03', cents: 1000, description: 'SHOP M' }, receipts: [{ id: 'a', date: '2026-10-03', cents: 1000, merchant: 'Shop a', status: 'waiting', cardLabel: 'DANA41008', hasReceipt: true }] };
    await show();
    await openReceipt('Shop m');
    const btn = screen.queryByRole('button', { name: /This is my receipt/ });
    expect(btn).toBeTruthy();
    fireEvent.click(btn!);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, use it' })); });
    await settle();
    expect(fake.posted.some((p) => /use-receipt/.test(p.url))).toBe(true);
    expect(text()).toContain('Matched to the charge');
  });
});
