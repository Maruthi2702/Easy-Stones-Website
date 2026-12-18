// @vitest-environment jsdom
// Credit Card Receipts → Statements (the Amex check): the tab opens for someone with only the
// Amex check switch, shows the month's lines with their status and the cards not set up, and a
// tile filters the list. The API is a fake keyed on the URL.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { clearCardsCache } from '../components/CardsPanel';
import { clearStatementsCache } from './StatementsPanel';
import { render, cleanup, fireEvent, act, screen, within } from '@testing-library/react';
import { bandIndex, ledgerOf, periodLabel, linePeople, personOptions, statusChoicesOf, visibleLines } from './statementsView';
import { statementTotals } from '../../../utils/statementMonth';
import type { StatementLine } from './statementsApi';

const line = (reference: string, o: Partial<StatementLine> = {}): StatementLine => ({
  reference, issuer: 'amex', date: '2026-11-05', description: 'CHEVRON 0207730', cardMember: 'MARUTHI PONUGUPATI', digits: '92069', cents: 1200, kind: 'charge',
  amexCategory: 'Transportation-Fuel', cityState: 'SEATTLE WA', cardId: 'c1', cardLabel: 'MARU92069', holderId: 'u1', holderName: 'Maruthi Ponugupati',
  expenseId: 'e1', expenseStatus: 'missing', status: 'missing', ...o
});
const LINES = [
  line('r1'),
  line('r2', { description: 'JINYA RAMEN BAR', cents: 5040, status: 'matched', expenseStatus: 'waiting', branch: 'Seattle',
    stage: { tone: 'wait', label: 'Waiting for Accounting', detail: 'Receipt of 11-05' } }),
  line('r3', { description: 'ONLINE PAYMENT - THANK YOU', cents: -50000, kind: 'credit', status: 'no_receipt', expenseId: null, expenseStatus: null }),
  line('r4', { description: 'OFFICE DEPOT', cardMember: 'SRINI MANAM', digits: '93018', cardId: null, cardLabel: '', holderName: '', status: 'no_card', expenseId: null, expenseStatus: null })
];
const ENCORE_LINES = [
  line('e1', { issuer: 'encore', description: 'LAMPLIGHTE* LAMPLIGHTE', cents: 9567, cardMember: 'TRACI HENRICKSON', digits: '8572', cardLabel: 'TRAC8572', holderName: 'Traci Henrickson' }),
  line('e2', { issuer: 'encore', description: 'AMAZON RETA* 3J8TH1CP3', cents: 2814, cardMember: 'THIVIKRAM VALLURU', digits: '8842', cardId: null, cardLabel: '', holderName: '', status: 'no_card', expenseId: null, expenseStatus: null })
];
const VIEW = {
  lines: [...LINES, ...ENCORE_LINES],
  unknownCards: [
    { issuer: 'amex' as const, digits: '93018', cardMember: 'SRINI MANAM', charges: 1, cents: 1200, first: '2026-11-05', last: '2026-11-05', suggestedUserId: 'u2' },
    { issuer: 'encore' as const, digits: '8842', cardMember: 'THIVIKRAM VALLURU', charges: 1, cents: 2814, first: '2026-11-15', last: '2026-11-15', suggestedUserId: '' }
  ],
  missingNow: { count: 4, cents: 6500 },
  missingByBank: { amex: { count: 3, cents: 4100 }, encore: { count: 1, cents: 2400 } },
  imports: [
    { id: 'i1', issuer: 'amex' as const, fileName: 'amex.xlsx', periodFrom: '2026-11-01', periodTo: '2026-11-07', lines: 4, added: 4, chargesCents: 7440, byName: 'Ann Count', at: '2026-11-08T17:00:00Z' },
    { id: 'i2', issuer: 'encore' as const, fileName: 'encore.xlsx', periodFrom: '2026-11-01', periodTo: '2026-11-16', lines: 2, added: 2, chargesCents: 12381, byName: 'Ann Count', at: '2026-11-20T17:00:00Z' }
  ],
  people: [{ id: 'u1', name: 'Maruthi Ponugupati', role: 'sales_rep', location: 'Seattle', active: true, card: 'MARU92069', encoreCard: '' }, { id: 'u2', name: 'Srini Manam', role: 'sales_rep', location: 'Seattle', active: true, card: '', encoreCard: '' }],
  missingFrom: '2026-11-01'
};
const posted: { url: string; body: unknown }[] = [];
let statementReads = 0;
/** Extra fields the fake server adds to the Statements answer (a test's own `monthImports`). */
let extra: Record<string, unknown> = {};
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST') { posted.push({ url: u, body: JSON.parse(String(init.body || '{}')) }); return ok({ check: { linked: 0, created: 1, retired: 0, cardsFound: 1 } }); }
  if (/\/statements\?month=/.test(u)) { statementReads += 1; return ok({ ...VIEW, ...extra }); }
  if (/\/card-receipts\/cards$/.test(u)) return ok({ cards: [], people: [] });
  if (/\/me$/.test(u)) return ok({ user: { id: 'a1', name: 'Ann Count', location: 'Seattle' }, card: null, categories: [], approverRoles: [], today: '2026-11-20' });
  if (/\/expenses/.test(u)) return ok({ expenses: [] });
  return ok({});
};
vi.mock('../../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));

const { default: CardReceiptsPage } = await import('../CardReceiptsPage');
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';

beforeEach(() => { clearStatementsCache(); clearCardsCache(); extra = {}; posted.length = 0; statementReads = 0; Element.prototype.scrollIntoView = () => {}; window.localStorage.clear(); });
afterEach(cleanup);

describe('the Statements tab', () => {
  it('opens on Statements for the Amex check switch alone, with lines, statuses and the cards not set up', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toBe('Statements');
    // Amex alone: its upload, its still-missing count, its four lines and its one unset card (no Cards tab to go to, so the box is here).
    expect(text()).toContain('Last uploaded Nov 8 by Ann Count');
    expect(text()).toContain('3 receipts missing · $41.00');
    expect(text()).toContain('Cards not set up · 1');
    expect(text()).toContain('SRINI MANAM');
    expect(text()).not.toContain('LAMPLIGHTE');
    expect(document.querySelectorAll('.ccr-st-lines tbody tr')).toHaveLength(4);
    // Rows carry no colour (every row is a statement line); the Status column says the approval stage.
    const rowOf = (merchant: string) => [...document.querySelectorAll('.ccr-st-lines tbody tr')].find((r) => r.textContent?.includes(merchant))!;
    for (const r of document.querySelectorAll('.ccr-st-lines tbody tr')) expect(r.className).toBe('');
    expect(rowOf('JINYA RAMEN BAR').textContent).toContain('Waiting for Accounting');
    expect(rowOf('JINYA RAMEN BAR').textContent).toContain('Receipt of 11-05');
    expect(rowOf('JINYA RAMEN BAR').querySelector('.ccr-branch')?.textContent).toBe('Seattle');
    expect(text()).toContain('No receipt needed');
    // The title's count is the bank's lines; the search, the round Filters icon and ⋯ (with Upload statement) sit in the page
    // header, and only the Bank dropdown is left on the tab row (Cardholder, Status and Category are in Filters).
    expect(document.querySelector('.ccr-hcount')?.textContent).toBe('4');
    expect(document.querySelector('.ccr-head .dsx')).toBeTruthy();
    expect(document.querySelector('.ccr-head .lf .lf-btn')).toBeTruthy();
    fireEvent.click(document.querySelector('.ccr-head .row-menu-btn')!);
    expect([...document.querySelectorAll('[role=menuitem]')].map((i) => i.textContent)).toEqual(['Upload statement']);
    expect(document.querySelectorAll('.ccr-tab-tools .ccr-dd-btn')).toHaveLength(1);
    expect(document.querySelector('.ccr-tab-tools .ccr-dd-btn')?.textContent).toContain('Bank');
    // The missing pill turns the Status filter to the receipts still waiting, and lists only those.
    fireEvent.click(screen.getByRole('button', { name: /3 receipts missing/ }));
    expect(document.querySelectorAll('.ccr-st-lines tbody tr')).toHaveLength(1);
  });

  it('keeps Encore apart: its own lines, last upload, missing count and uploads', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
    fireEvent.click([...document.querySelectorAll('.ccr-dd-btn')].find((b) => b.textContent?.startsWith('Bank'))!);
    fireEvent.click([...document.querySelectorAll('.ccr-opt')].find((o) => o.textContent?.startsWith('Encore'))!);
    expect(document.querySelectorAll('.ccr-st-lines tbody tr')).toHaveLength(2);
    expect(text()).toContain('Last uploaded Nov 20 by Ann Count');
    expect(text()).toContain('1 receipts missing · $24.00');
    expect(text()).toContain('LAMPLIGHTE');
    expect(text()).not.toContain('JINYA RAMEN BAR');
    expect(text()).not.toContain('amex.xlsx');
    expect(text()).toContain('encore.xlsx');
    expect(text()).toContain('THIVIKRAM VALLURU');
  });

  it('Encore has no summary sheet: its badge is the statement cycle the file names and whether every line is here', async () => {
    const encoreUpload = { id: 'i3', issuer: 'encore' as const, fileName: 'Transactions.xlsx', periodFrom: '2026-11-01', periodTo: '2026-11-16', statementMonth: '2026-11', lines: 2, added: 2, chargesCents: 12381, byName: 'Ann Count', at: '2026-11-20T17:00:00Z' };
    const open = async () => {
      render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
      await settle();
      fireEvent.click([...document.querySelectorAll('.ccr-dd-btn')].find((b) => b.textContent?.startsWith('Bank'))!);
      fireEvent.click([...document.querySelectorAll('.ccr-opt')].find((o) => o.textContent?.startsWith('Encore'))!);
    };
    extra = { monthImports: [{ ...encoreUpload, summary: { cycles: [{ day: '2026-11-16', month: '2026-11', count: 2 }] } }] };
    await open();
    expect(document.querySelector('.ccr-stl .ccr-st-match.is-ok')?.textContent).toContain('Encore statement closing Nov 16 · all 2 lines here');
    expect(document.querySelector('.ccr-stl')?.textContent).not.toContain('summary');
    cleanup();
    // An upload saved before the cycle was kept has nothing to show; Amex never gets one.
    extra = { monthImports: [encoreUpload] };
    clearStatementsCache();
    await open();
    expect(document.querySelector('.ccr-stl .ccr-st-match')).toBeNull();
  });

  it('with the Cards tab, Statements only counts the unset cards and the Cards tab sets them up (both banks)', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements', 'manage_company_cards'] }} />);
    await settle();
    expect(text()).toContain('1 Amex card not set up.');
    expect(text()).not.toContain('Cards not set up · ');
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Set up in Cards')!);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toBe('Cards');
    expect(text()).toContain('Cards not set up · 2');
    expect(text()).toContain('SRINI MANAM');
    expect(text()).toContain('THIVIKRAM VALLURU');
  });

  it('sets up a card with the suggested holder', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Set up card')!;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await settle();
    expect(posted).toEqual([{ url: expect.stringContaining('/api/card-receipts/statements/cards'), body: { digits: '93018', userId: 'u2', replace: false, issuer: 'amex' } }]);
    expect(text()).toContain('Card set up · 1 Missing receipt row made');
  });

  it('flags a card that is set up but nobody holds, with an Assign button that goes to Cards', async () => {
    extra = { unheldCards: [{ issuer: 'amex', cardId: 'c9', label: 'CHRI91608', cardMember: 'CHRISTINA X', charges: 1, cents: 99, first: '2026-11-23', last: '2026-11-23' },
      { issuer: 'encore', cardId: 'c8', label: 'ENCO1234', cardMember: 'SOMEONE', charges: 2, cents: 500, first: '2026-11-02', last: '2026-11-03' }] };
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements', 'view_all_card_receipts', 'manage_company_cards'] }} />);
    await settle();
    fireEvent.click([...document.querySelectorAll('.ccr-tab')].find((t) => t.textContent === 'Statements')!);
    await settle();
    // Amex's tab names only Amex's card.
    expect(text()).toContain('Cards nobody holds · 1');
    expect(text()).toContain('prints the Card Member as CHRISTINA X');
    expect(text()).toContain('CHRI91608');
    expect(text()).not.toContain('ENCO1234');
    const assign = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Assign cardholder')!;
    expect(assign).toBeTruthy();
    fireEvent.click(assign);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toBe('Cards');
  });

  it('says nothing when every set-up card has a holder', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
    expect(text()).not.toContain('nobody holds');
  });

  it('is not offered without the switch', async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'u1', displayName: 'Maruthi', permissions: ['use_card_receipts', 'view_all_card_receipts'] }} />);
    await settle();
    expect([...document.querySelectorAll('.ccr-tab')].map((t) => t.textContent)).not.toContain('Statements');
  });
});

describe('the uploads log follows the statement month (2026-12-11)', () => {
  const up = (id: string, o: Record<string, unknown>) => ({ id, issuer: 'amex' as const, fileName: `${id}.xlsx`, periodFrom: '2026-10-30', periodTo: '2026-11-27', lines: 971, added: 0, chargesCents: 20687965, byName: 'Krish', at: '2026-12-11T17:00:00Z', statementMonth: '2026-11', ...o });
  const SEEN = [
    up('nov-a', { added: 82, at: '2026-11-28T17:00:00Z' }), up('nov-b', { added: 0 }),
    up('dec-a', { periodFrom: '2026-11-28', periodTo: '2026-12-29', statementMonth: '2026-12', added: 292, at: '2026-12-08T17:00:00Z' })
  ];
  const openIt = async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
  };
  const files = () => [...document.querySelectorAll('table.ccr-st-uploads tbody tr')].map((r) => r.querySelector('.ccr-st-file')?.textContent);

  it('lists only the month on screen, a repeat that added nothing faded, and All months shows the whole log', async () => {
    extra = { imports: [...SEEN, ...VIEW.imports], monthImports: [SEEN[1], SEEN[0]] };
    await openIt();
    expect(files()).toEqual(['nov-b.xlsx', 'nov-a.xlsx']);
    expect(document.querySelector('.ccr-st-uh')?.textContent).toContain('Amex uploads · ');
    expect(document.querySelector('.ccr-st-uh')?.textContent).toContain('statement · 2');
    const rows = [...document.querySelectorAll('table.ccr-st-uploads tbody tr')];
    expect(rows[0]!.className).toBe('is-nochange');
    expect(rows[0]!.textContent).toContain('No new lines');
    expect(rows[1]!.className).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'All months' }));
    expect(files()).toEqual(['nov-a.xlsx', 'nov-b.xlsx', 'dec-a.xlsx', 'amex.xlsx']);
    expect(document.querySelector('.ccr-st-uh')?.textContent).toContain('all months · 4');
    fireEvent.click(screen.getByRole('button', { name: 'This statement' }));
    expect(files()).toEqual(['nov-b.xlsx', 'nov-a.xlsx']);
  });

  it('says so when the month has no uploads, and offers all months instead of other months’ rows', async () => {
    extra = { imports: SEEN, monthImports: [] };
    await openIt();
    expect(files()).toEqual([]);
    expect(text()).toContain('No Amex uploads for the');
    fireEvent.click(screen.getByRole('button', { name: 'Show all months' }));
    expect(files()).toHaveLength(3);
  });

  it('an older server that sends no month list still shows the whole log, with no switch', async () => {
    extra = { imports: SEEN };
    await openIt();
    expect(files()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'All months' })).toBeNull();
  });
});

describe('the Statements tab on a phone (owner’s design, 2026-11-26)', () => {
  const phone = (on: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  };
  beforeEach(() => phone(true));
  afterEach(() => { delete (window as { matchMedia?: unknown }).matchMedia; });
  const open = async () => {
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
  };

  it('lists lines under a heading per day, holder and card ID first, the stage as coloured words on the right', async () => {
    await open();
    const day = screen.getAllByRole('region', { name: 'Thu, Nov 5' })[0]!;
    const row = within(day).getByText('JINYA RAMEN BAR').closest('.ccr-pr') as HTMLElement;
    expect(within(row).getByText('Maruthi Ponugupati')).toBeTruthy();
    expect(within(row).getByText('MARU92069')).toBeTruthy();
    expect(within(row).getByText('Waiting for Accounting').className).toContain('is-wait');
    expect(within(row).getByText('Receipt of 11-05')).toBeTruthy();
    expect(row.className).not.toContain('is-ok');
    // A credit is green and a line with no card says so.
    expect(text()).toContain('−$500.00');
  });

  it('counts only this month in the pill and says nothing about other months', async () => {
    extra = { missingMonthByBank: { amex: { count: 2, cents: 3000 }, encore: { count: 0, cents: 0 } } };
    await open();
    const card = document.querySelector('.ccr-stl')?.textContent || '';
    expect(card).toContain('2 receipts missing · $30.00');
    expect(card).not.toContain('other statement months');
  });

  it('says what is missing in a card, and Show them filters to those lines', async () => {
    await open();
    expect(document.querySelector('.ccr-stl')?.textContent).toContain('3 receipts missing');
    expect(screen.queryByText('ONLINE PAYMENT - THANK YOU')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /3 receipts missing/ }));
    await settle();
    expect(screen.queryByText('ONLINE PAYMENT - THANK YOU')).toBeNull();
    expect(screen.getByText('CHEVRON 0207730')).toBeTruthy();
  });

  it('opens with the ledger folded, Show ledger opens it, and the choice is remembered', async () => {
    await open();
    const card = () => document.querySelector('.ccr-stl.is-phone')!;
    expect(card().textContent).toContain('Statement total · 4 lines');
    expect(card().querySelector('.ccr-stl-big')?.textContent).toBe('$74.40');
    expect(card().querySelector('.ccr-stl-rows')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show ledger' }));
    expect(card().querySelectorAll('.ccr-stl-rows > div')).toHaveLength(4);
    expect(window.localStorage.getItem('ccr-statements-ledger')).toBe('open');
    cleanup();
    await open();
    expect(screen.getByRole('button', { name: 'Hide ledger' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide ledger' }));
    expect(window.localStorage.getItem('ccr-statements-ledger')).toBe('folded');
  });

  it('keeps the uploads behind one row', async () => {
    await open();
    const details = document.querySelector('details.ccr-st-up') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toContain('Amex uploads · 1');
    expect(details.textContent).toContain('Ann Count');
    expect(document.querySelector('table.ccr-st-uploads')).toBeNull();
  });

  it('lists the month’s uploads in the one row, repeats that added nothing faded, All months one tap away', async () => {
    const mk = (id: string, o: Record<string, unknown>) => ({ ...VIEW.imports[0]!, id, ...o });
    extra = { imports: [mk('a', { added: 0 }), mk('b', { added: 5, byName: 'Bo' }), mk('c', { byName: 'Cy', statementMonth: '2026-12' })], monthImports: [mk('a', { added: 0 }), mk('b', { added: 5, byName: 'Bo' })] };
    await open();
    const details = document.querySelector('details.ccr-st-up') as HTMLDetailsElement;
    expect(details.querySelector('summary')?.textContent).toContain('statement · 2');
    expect(details.querySelectorAll('.ccr-st-up-row')).toHaveLength(2);
    expect(details.querySelectorAll('.ccr-st-up-row.is-nochange')).toHaveLength(1);
    expect(details.textContent).not.toContain('Cy');
    fireEvent.click(within(details).getByRole('button', { name: 'All months' }));
    expect(details.querySelectorAll('.ccr-st-up-row')).toHaveLength(3);
  });
});

describe('the Statements view rules', () => {
  it('labels a period', () => {
    expect(periodLabel('2026-09-29', '2026-10-29')).toBe('Sep 29 – Oct 29, 2026');
    expect(periodLabel('2026-11-01', '2026-11-07')).toBe('Nov 1–7, 2026');
    expect(periodLabel('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026 – Jan 3, 2027');
    expect(periodLabel(null, '2026-01-01')).toBe('');
  });
  it('searches and filters lines, the tiles counting the search', () => {
    const v = visibleLines(LINES, { search: 'srini', status: 'all' });
    expect(v.rows.map((l) => l.reference)).toEqual(['r4']);
    const m = visibleLines(LINES, { search: '', status: 'missing' });
    expect(m.rows.map((l) => l.reference)).toEqual(['r1']);
    // A line a receipt answers counts under its expense's status (r2 is waiting for approval), so Matched is no longer a Status.
    expect(m.counts.waiting).toEqual({ count: 1, cents: 5040 });
  });
  it('filters by category, counting each choice against the others', () => {
    const lines = [line('c1', { amexCategory: 'Restaurant-Restaurant' }), line('c2', { amexCategory: 'Merchandise & Supplies-Groceries' }), line('c3', { amexCategory: 'Restaurant-Bar & Café', status: 'matched' })];
    const v = visibleLines(lines, { search: '', status: 'all', category: 'Restaurant' });
    expect(v.rows.map((l) => l.reference)).toEqual(['c1', 'c3']);
    expect(v.categories).toEqual([{ name: 'Merchandise & Supplies', count: 1 }, { name: 'Restaurant', count: 2 }]);
    expect(visibleLines(lines, { search: '', status: 'matched' }).categories).toEqual([{ name: 'Restaurant', count: 1 }]);
  });
  it('uses Expenses\' Status values: a receipt-backed line takes its expense\'s status, every line counted once', () => {
    const lines = [
      line('s1'), // missing receipt
      line('s2', { status: 'matched', expenseStatus: 'draft' }), line('s3', { status: 'matched', expenseStatus: 'waiting' }),
      line('s4', { status: 'awaiting', expenseStatus: 'waiting' }), // an Admin's charge waiting for Accounting is still waiting for approval
      line('s5', { status: 'matched', expenseStatus: 'sent_back' }), line('s6', { status: 'matched', expenseStatus: 'approved' }),
      line('s7', { kind: 'credit', status: 'no_receipt', expenseId: null, expenseStatus: null })
    ];
    const v = visibleLines(lines, { search: '', status: 'all' });
    expect(Object.fromEntries(Object.entries(v.counts).map(([k, c]) => [k, c!.count]))).toEqual({ missing: 1, draft: 1, waiting: 2, sent_back: 1, approved: 1, no_receipt: 1 });
    expect(visibleLines(lines, { search: '', status: 'waiting' }).rows.map((l) => l.reference)).toEqual(['s3', 's4']);
    // Expenses' four always (no Draft), in its order and words, then only the other kinds that have lines.
    expect(statusChoicesOf(v.counts).map((c) => c.label)).toEqual(['Missing receipt', 'Waiting for approval', 'Sent back', 'Approved', 'No receipt needed']);
    expect(statusChoicesOf({}).map((c) => c.label)).toEqual(['Missing receipt', 'Waiting for approval', 'Sent back', 'Approved']);
  });
  it('filters by the People field: ticked cardholders only, none = everyone, other filters counting against it', () => {
    const lines = [...LINES.map((l) => (l.cardId ? l : { ...l, holderId: '' })), line('p1', { holderId: 'u9', holderName: 'Dana Whitfield', branch: 'Dallas', status: 'matched', expenseStatus: 'approved' })];
    expect(visibleLines(lines, { search: '', status: 'all', people: [] }).rows).toHaveLength(5);
    const one = visibleLines(lines, { search: '', status: 'all', people: ['u9'] });
    expect(one.rows.map((l) => l.reference)).toEqual(['p1']);
    expect(one.counts.approved?.count).toBe(1);
    // A line on a card nobody holds has no person to tick, so it only shows for everyone.
    expect(visibleLines(lines, { search: '', status: 'all', people: ['u1'] }).rows.map((l) => l.reference)).toEqual(['r1', 'r2', 'r3']);
    // The options are the lines' holders (one entry each, A–Z), shaped like Expenses' People field.
    expect(linePeople(lines, [], null).map((p) => [p.value, p.label, p.location])).toEqual([['u9', 'Dana Whitfield', 'Dallas'], ['u1', 'Maruthi Ponugupati', '']]);
  });
  it('filters by Statement: matched = a row in the Expenses tab, counting each choice against the others', () => {
    // r1 / r2 have an expense row, r3 (a payment) and r4 (card not set up) have none; a removed Missing row doesn't count.
    const lines = [...LINES, line('r5', { status: 'dismissed' })];
    const on = visibleLines(lines, { search: '', status: 'all', matched: 'on' });
    expect(on.rows.map((l) => l.reference)).toEqual(['r1', 'r2']);
    expect(visibleLines(lines, { search: '', status: 'all', matched: 'off' }).rows.map((l) => l.reference)).toEqual(['r3', 'r4', 'r5']);
    expect(on.matches).toEqual({ '': 5, on: 2, off: 3 });
    // The choices count against the other filters (Status here), the Status counts against Statement.
    const missing = visibleLines(lines, { search: '', status: 'missing', matched: 'off' });
    expect(missing.matches).toEqual({ '': 1, on: 1, off: 0 });
    expect(on.counts.missing?.count).toBe(1);
  });
  it('lays the ledger out as the bank does: charges + interest = total, credits and payments apart', () => {
    const t = statementTotals([{ cents: 6240, description: 'A' }, { cents: 700, description: 'Interest Charge on Pay Over Time' }, { cents: -5400, description: 'REFUND' }, { cents: -50000, description: 'ONLINE PAYMENT - THANK YOU' }]);
    const l = ledgerOf(t);
    expect(l.total).toEqual({ count: 2, cents: 6940 });
    expect(l.credits).toEqual({ count: 1, cents: -5400 });
    expect(l.payments).toEqual({ count: 1, cents: -50000 });
  });
  it('puts the “dated before” band at the first line older than the statement', () => {
    expect(bandIndex(['2026-11-05', '2026-10-30', '2026-10-29', '2026-10-28'], '2026-10-30')).toBe(2);
    expect(bandIndex(['2026-10-29', '2026-10-28'], '2026-10-30')).toBe(0);
    expect(bandIndex(['2026-11-05'], '2026-10-30')).toBe(-1);
    expect(bandIndex(['2026-10-01'], '')).toBe(-1);
  });
  it('offers active people after Leave it for now, saying whose card would be replaced', () => {
    expect(personOptions(VIEW.people).map((o) => o.label)).toEqual(['Leave it for now', 'Maruthi Ponugupati', 'Srini Manam']);
    expect(personOptions(VIEW.people)[1]!.description).toContain('MARU92069');
  });
});

describe('coming back to the Statements tab', () => {
  it('reads the month again after 30 seconds away, quietly (the lines stay), and not sooner', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
    render(<CardReceiptsPage currentUser={{ _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements'] }} />);
    await settle();
    const first = statementReads;
    expect(first).toBeGreaterThan(0);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(statementReads).toBe(first);
    now.mockReturnValue(5_000_000 + 31_000);
    window.dispatchEvent(new Event('focus'));
    expect(text()).toContain('OFFICE DEPOT');
    await settle();
    expect(statementReads).toBe(first + 1);
    expect(text()).toContain('OFFICE DEPOT');
    now.mockRestore();
  });
});
