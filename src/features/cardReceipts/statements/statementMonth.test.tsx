// @vitest-environment jsdom
// Statements by statement month (2026-12-11; src/utils/statementMonth.ts): the tab names the statement, adds it up (P&L without
// card payments), says whether it matches Amex's summary, tags lines dated before the statement began and downloads it; the upload
// names its statement month and won't upload lines already on another month until the person picks. The API is a fake.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { clearCardsCache } from '../components/CardsPanel';
import { clearStatementsCache } from './StatementsPanel';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import type { StatementLine } from './statementsApi';

const written: unknown[][] = [];
vi.mock('./statementExcel', () => ({ writeStatementExcel: async (...args: unknown[]) => { written.push(args); } }));

const line = (reference: string, o: Partial<StatementLine> = {}): StatementLine => ({
  reference, issuer: 'amex', date: '2026-11-05', description: 'CHEVRON 0207730', cardMember: 'MARUTHI PONUGUPATI', digits: '92069', cents: 1200, kind: 'charge',
  amexCategory: 'Transportation-Fuel', cityState: 'SEATTLE WA', cardId: 'c1', cardLabel: 'MARU92069', holderId: 'u1', holderName: 'Maruthi Ponugupati',
  expenseId: 'e1', expenseStatus: 'missing', status: 'missing', ...o
});
const LINES = [
  line('r1', { date: '2026-10-28' }),
  line('r2', { description: 'JINYA RAMEN BAR', cents: 5040 }),
  line('r3', { description: 'ONLINE PAYMENT - THANK YOU', cents: -50000, kind: 'credit', status: 'no_receipt', expenseId: null, expenseStatus: null }),
  line('r4', { description: 'Interest Charge on Pay Over Time Purchases', cents: 700, kind: 'fee', status: 'no_receipt', expenseId: null, expenseStatus: null })
];
const upload = (o: Record<string, unknown>) => ({ id: 'i1', issuer: 'amex' as const, fileName: 'activity.xlsx', periodFrom: '2026-10-30', periodTo: '2026-11-27',
  statementMonth: '2026-11', lines: 3, added: 3, chargesCents: 6940, byName: 'Karunakar', at: '2026-11-28T17:00:00Z', ...o });
const VIEW = {
  lines: LINES, unknownCards: [], missingNow: { count: 0, cents: 0 }, missingByBank: { amex: { count: 0, cents: 0 }, encore: { count: 0, cents: 0 } },
  imports: [], people: [], missingFrom: '2026-10-26',
  monthImports: [
    upload({ id: 'i2', lines: 4, added: 1, at: '2026-12-11T17:00:00Z', summary: { bank: { charges: 6240, interest: 700, paymentsCredits: -50000 } } }),
    upload({})
  ]
};
const PREVIEW = {
  preview: true, lines: 4, added: 0, known: 4, charges: 2, chargesCents: 6940,
  counts: Object.fromEntries(['missing', 'matched', 'awaiting', 'no_card', 'unassigned', 'before_start', 'no_receipt', 'refunded', 'dismissed'].map((k) => [k, { count: 0, cents: 0 }])),
  unknownCards: [], people: [], check: { linked: 0, created: 0, retired: 0, cardsFound: 0 }, period: { from: '2026-11-28', to: '2026-12-27' }, missingFrom: '2026-10-26',
  defaultMonth: '2026-12', elsewhere: [{ month: '2026-11', count: 4 }],
  totals: { charges: { count: 2, cents: 6240 }, interest: { count: 1, cents: 700 }, credits: { count: 0, cents: 0 }, payments: { count: 1, cents: -50000 },
    total: { count: 4, cents: -43060 }, pnl: { count: 3, cents: 6940 } },
  summaryCheck: null, early: { count: 0, from: '', to: '' }
};
let previewExtra: Record<string, unknown> = {};
const sent: { url: string; fields: Record<string, string> }[] = [];
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
const answer = (url: string, init?: RequestInit) => {
  const u = String(url);
  if (init?.method === 'POST' && init.body instanceof FormData) {
    const fields = Object.fromEntries([...init.body.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    sent.push({ url: u, fields });
    if (fields.issuer === 'encore') {
      // Encore's Statement Cycle: "two.xlsx" spans October's and November's statements, "one.xlsx" is on November's only.
      const two = (init.body.get('file') as File).name === 'two.xlsx';
      const month = fields.statementMonth || ((init.body.get('file') as File).name === 'late.xlsx' ? '2026-12' : '2026-11');
      const byCycle = two && fields.byCycle !== '0';
      const cycles = two ? [{ day: '2026-10-16', month: '2026-10', count: 2 }, { day: '2026-11-16', month: '2026-11', count: 3 }] : [{ day: '2026-11-16', month: '2026-11', count: 5 }];
      const mismatch = cycles.filter((c) => !byCycle && c.month !== month).reduce((n, c) => n + c.count, 0);
      return ok({ ...PREVIEW, lines: 5, preview: /preview$/.test(u), statementMonth: month, defaultMonth: '2026-11', elsewhere: [], byCycle, cycle: { cycles, mismatch, unknown: 0 } });
    }
    const month = fields.statementMonth || PREVIEW.defaultMonth;
    // Lines already on November are "elsewhere" for any other month.
    return ok({ ...PREVIEW, ...previewExtra, preview: /preview$/.test(u), statementMonth: month, elsewhere: month === '2026-11' ? [] : PREVIEW.elsewhere });
  }
  if (/\/card-receipts\/cards$/.test(u)) return ok({ cards: [], people: [] });
  if (/\/statements\/export/.test(u)) return ok({ month: '2026-11', issuer: 'amex', lines: [] });
  if (/\/statements\?month=/.test(u)) return ok(VIEW);
  if (/\/me$/.test(u)) return ok({ user: { id: 'a1', name: 'Ann Count', location: 'Seattle' }, card: null, categories: [], approverRoles: [], today: '2026-12-11' });
  if (/\/expenses/.test(u)) return ok({ expenses: [] });
  return ok({});
};
vi.mock('../../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
vi.mock('../../../api/stagedUpload', () => ({
  fileBody: async (file: File, _p: string, fields: Record<string, string | undefined>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.append(k, v);
    f.append('file', file);
    return f;
  }
}));

const { default: CardReceiptsPage } = await import('../CardReceiptsPage');
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const text = () => document.body.textContent || '';
/** Upload statement is in the header's round ⋯ menu (2026-12-11). */
const clickUpload = async () => {
  fireEvent.click(document.querySelector('.ccr-head .row-menu-btn')!);
  fireEvent.click([...document.querySelectorAll('[role=menuitem]')].find((i) => i.textContent?.includes('Upload statement'))!);
  await settle();
};
const ACCOUNTING = { _id: 'a1', displayName: 'Ann Count', role: 'accounting', permissions: ['check_amex_statements', 'export_card_receipts'] };

beforeEach(() => { clearStatementsCache(); clearCardsCache(); previewExtra = {}; sent.length = 0; written.length = 0; Element.prototype.scrollIntoView = () => {}; window.localStorage.clear(); });
afterEach(cleanup);

describe('the Statements tab by statement month', () => {
  it('names the statement and its period, adds it up without card payments, and checks it against Amex’s summary', async () => {
    render(<CardReceiptsPage currentUser={ACCOUNTING} />);
    await settle();
    expect(document.querySelector('.ccr-month-l')?.textContent).toContain('statement');
    expect(document.querySelector('.ccr-month-l small')?.textContent).toBe('Amex · Oct 30 – Nov 27, 2026');
    const card = document.querySelector('.ccr-stl')!;
    expect(card.textContent).toContain('Last uploaded Dec 11 by Karunakar');
    expect(card.querySelector('.ccr-st-match.is-ok')?.textContent).toBe('Matches Amex’s summary');
    // The ledger (option B): Charges + Interest = Total, then Refunds & credits and Card payments, which are not in the P&L.
    const rows = [...card.querySelectorAll('.ccr-stl-rows > div')].map((r) => r.textContent);
    expect(rows).toEqual(['Charges · 2$62.40', '+ Interest · 1$7.00', 'Total · 3$69.40', 'Refunds & credits · 0$0.00', 'Card payments · 1Not in the P&L−$500.00']);
    // The Oct 28 line posted on this statement: it is listed under one band, not tagged on its row.
    const band = document.querySelectorAll('.ccr-st-bandrow');
    expect(band).toHaveLength(1);
    expect(band[0]!.textContent).toBe('Dated before Oct 30 · billed on this statement');
    expect(band[0]!.nextElementSibling?.textContent).toContain('10-28-2026');
    expect(document.querySelector('.ccr-st-before')).toBeNull();
  });

  it('opens the figures behind a summary that doesn’t match: lines, Amex’s, the difference and which upload they came from', async () => {
    const bank = (VIEW.monthImports[0] as unknown as { summary: { bank: { charges: number; interest: number; paymentsCredits: number } } }).summary.bank;
    const was = { ...bank };
    bank.interest = 900; // Amex says $9.00 interest, the lines hold $7.00
    try {
      render(<CardReceiptsPage currentUser={ACCOUNTING} />);
      await settle();
      const pill = document.querySelector('.ccr-stl .ccr-st-match.is-off') as HTMLButtonElement;
      expect(pill.textContent).toBe('Doesn’t match Amex’s summary');
      expect(document.querySelector('.ccr-st-why')).toBeNull();
      fireEvent.click(pill);
      expect(pill.getAttribute('aria-expanded')).toBe('true');
      const rows = [...document.querySelectorAll('.ccr-st-why tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
      expect(rows).toEqual([
        ['Charges', '$62.40', '$62.40', '—'],
        ['Interest', '$7.00', '$9.00', '−$2.00'],
        ['Charges + interest', '$69.40', '$71.40', '−$2.00'],
        ['Payments & credits', '−$500.00', '−$500.00', '—']
      ]);
      expect(document.querySelector('.ccr-st-why tr.is-off')?.textContent).toContain('Charges + interest');
      expect(document.querySelector('.ccr-st-why')?.textContent).toContain('from the Dec 11 upload (activity.xlsx');
      fireEvent.click(pill);
      expect(document.querySelector('.ccr-st-why')).toBeNull();
    } finally { Object.assign(bank, was); }
  });

  it('says “less $1.26 of adjustments” when only a credit the bank’s total leaves out explains the gap, and names it', async () => {
    LINES.push(line('adj1', { description: 'ADJ PURCHASE FIN CHG', cents: -126, kind: 'credit', status: 'no_receipt', expenseId: null, expenseStatus: null }));
    try {
      render(<CardReceiptsPage currentUser={ACCOUNTING} />);
      await settle();
      const pill = document.querySelector('.ccr-stl .ccr-st-match.is-adj') as HTMLButtonElement;
      expect(pill.textContent).toBe('Matches Amex’s summary, less $1.26 of adjustments');
      expect(document.querySelector('.ccr-stl .ccr-st-match.is-off')).toBeNull();
      fireEvent.click(pill);
      expect(document.querySelector('.ccr-st-why-adj')?.textContent).toBe('11-05-2026 · ADJ PURCHASE FIN CHG−$1.26');
      expect(document.querySelector('.ccr-st-why tr.is-adj')?.textContent).toContain('Payments & credits');
    } finally { LINES.pop(); }
  });

  it('downloads the statement for someone with an Export switch', async () => {
    render(<CardReceiptsPage currentUser={ACCOUNTING} />);
    await settle();
    const btn = document.querySelector('.ccr-stl-dl')!;
    fireEvent.click(btn);
    await settle();
    expect(written).toHaveLength(1);
    expect(written[0]![2]).toBe('amex');
    expect(written[0]![3]).toEqual({ charges: 6240, interest: 700, paymentsCredits: -50000 });
  });

  it('offers no download without an Export switch', async () => {
    render(<CardReceiptsPage currentUser={{ ...ACCOUNTING, permissions: ['check_amex_statements'] }} />);
    await settle();
    expect(document.querySelector('.ccr-stl')).toBeTruthy();
    expect(document.querySelector('.ccr-stl-dl')).toBeNull();
  });
});

describe('uploading to a statement month', () => {
  it('starts on the file’s month, and won’t upload lines already on another month until the person picks', async () => {
    render(<CardReceiptsPage currentUser={ACCOUNTING} />);
    await settle();
    await clickUpload();
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'activity.xlsx')] } });
    await settle();
    expect(sent[0]!.fields.statementMonth).toBeUndefined();
    expect(text()).toContain('December 2026 statement');
    expect(text()).toContain('4 of these lines are on the November 2026 statement');
    const submit = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Upload to December') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    // "Move all 4 lines to December" lets it go, and the upload says so.
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Move all 4 lines to December')!);
    expect(submit.disabled).toBe(false);
    // "Use November 2026" switches the month instead, and the warning goes.
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Use November 2026')!);
    await settle();
    expect(sent.at(-1)!.fields.statementMonth).toBe('2026-11');
    expect(text()).not.toContain('of these lines are on');
    const toNovember = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Upload to November') as HTMLButtonElement;
    expect(toNovember.disabled).toBe(false);
    fireEvent.click(toNovember);
    await settle();
    const imported = sent.find((s) => /\/import$/.test(s.url))!;
    expect(imported.fields).toMatchObject({ statementMonth: '2026-11', issuer: 'amex' });
    expect(imported.fields.elsewhere).toBeUndefined();
  });

  const openEncore = async (name: string) => {
    render(<CardReceiptsPage currentUser={ACCOUNTING} />);
    await settle();
    await clickUpload();
    fireEvent.click([...document.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Encore')!);
    fireEvent.change(document.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [new File(['x'], name)] } });
    await settle();
  };
  const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;

  it('Encore: says which statement the file is on, and warns (never blocks) when the month is another', async () => {
    await openEncore('one.xlsx');
    expect(document.querySelector('.ccr-st-cycle.is-ok')?.textContent).toBe('Encore puts these lines on the statement closing Nov 16, 2026.');
    cleanup();
    // "late.xlsx": the fake answers as if December had been picked.
    await openEncore('late.xlsx');
    const warn = document.querySelector('.ccr-st-cycle.is-warn')!;
    expect(warn.textContent).toContain('Encore puts these lines on the statement closing Nov 16, 2026, which is November 2026, not December 2026.');
    expect(button('Upload to December').disabled).toBe(false);
    fireEvent.click(button('Use November 2026'));
    await settle();
    expect(sent.at(-1)!.fields.statementMonth).toBe('2026-11');
    expect(document.querySelector('.ccr-st-cycle.is-ok')).not.toBeNull();
  });

  it('Encore: a file over two statements puts each line on its own unless told otherwise', async () => {
    await openEncore('two.xlsx');
    expect(text()).toContain('This file holds 2 Encore statements, closing Oct 16, 2026 (2 lines), Nov 16, 2026 (3 lines).');
    expect(button('Put each line on its own statement').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('October 2026 and November 2026 statements');
    expect(button('Upload to October and November').disabled).toBe(false);
    fireEvent.click(button('Put them all on November'));
    await settle();
    expect(sent.at(-1)!.fields.byCycle).toBe('0');
    expect(button('Upload to November').disabled).toBe(false);
    fireEvent.click(button('Put each line on its own statement'));
    await settle();
    expect(sent.at(-1)!.fields.byCycle).toBe('1');
    fireEvent.click(button('Upload to October and November'));
    await settle();
    expect(sent.find((x) => /\/import$/.test(x.url))!.fields).toMatchObject({ issuer: 'encore', statementMonth: '2026-11', byCycle: '1' });
  });
});

describe('the upload step names a card nobody holds', () => {
  const UNHELD = [{ issuer: 'amex', cardId: 'c9', label: 'CHRI91608', cardMember: 'CHRISTINA X', charges: 1, cents: 99, first: '2026-11-23', last: '2026-11-23' }];
  const pickFile = async () => {
    await clickUpload();
    fireEvent.change(document.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [new File(['x'], 'activity.xlsx')] } });
    await settle();
  };

  it('offers Assign now to someone with Manage cards: it leaves the upload and opens Cards', async () => {
    previewExtra = { unheldCards: UNHELD };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<CardReceiptsPage currentUser={{ ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'manage_company_cards'] }} />);
    await settle();
    await pickFile();
    expect(text()).toContain('nobody holds yet');
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Assign CHRI91608 now')!);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toBe('Cards');
    expect(text()).not.toContain('Upload statement');
  });

  it('stays in the upload when they decline the warning', async () => {
    previewExtra = { unheldCards: UNHELD };
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<CardReceiptsPage currentUser={{ ...ACCOUNTING, permissions: [...ACCOUNTING.permissions, 'manage_company_cards'] }} />);
    await settle();
    await pickFile();
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Assign CHRI91608 now')!);
    await settle();
    expect(document.querySelector('.ccr-tab.is-on')?.textContent).toBe('Statements');
    expect(text()).toContain('nobody holds yet');
  });

  it('only names the card, with no button, without Manage cards', async () => {
    previewExtra = { unheldCards: UNHELD };
    render(<CardReceiptsPage currentUser={ACCOUNTING} />);
    await settle();
    await pickFile();
    expect(text()).toContain('CHRI91608');
    expect([...document.querySelectorAll('button')].some((b) => /Assign CHRI91608 now/.test(b.textContent || ''))).toBe(false);
  });
});
