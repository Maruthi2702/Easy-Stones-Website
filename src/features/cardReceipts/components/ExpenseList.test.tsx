// @vitest-environment jsdom
// The Expenses table: what each row shows, the green row for a receipt a bank line answers, the receipt's thumbnail kinds, the status
// with its approvals and tags, ticking rows, a row's ⋯ menu, the totals line — and that a phone is handed to the cards instead.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import ExpenseList, { ApprovalChips, ExpenseStatus, StatusChip, Thumb } from './ExpenseList';

const categories = [{ _id: 'c1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const exp = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: 'u1', holderName: 'Maria Lopez', cardId: 'c', cardLabel: 'MARI92069', location: 'Seattle', issuer: 'amex', date: '2026-11-03', merchant: `Shell ${id}`, cents: 4150,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', subcategory: '', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '', lostReason: '', status: 'approved', approval: null, sentBack: null, voided: null, createdAt: '', updatedAt: '', history: [], mine: false, canDecide: false, ...over
});
afterEach(cleanup);

const draw = (rows: ReturnType<typeof exp>[], over: Record<string, unknown> = {}) => {
  const onOpen = vi.fn();
  render(<ExpenseList rows={rows as never} isPhone={false} categories={categories as never} showHolder={false} shownCents={8300} shownCount={rows.length} onOpen={onOpen} {...over} />);
  return onOpen;
};

describe('StatusChip and Thumb', () => {
  it('a status chip uses the status’s own word, and an unknown status shows as it is', () => {
    render(<><StatusChip status="approved" /><StatusChip status="weird" /></>);
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getByText('weird').className).toContain('is-draft');
  });
  it('the thumbnail is the photo, "PDF", a lost box or an empty one', () => {
    const { container, rerender } = render(<Thumb e={exp('a', { receiptUrl: 'https://x/a.jpg' }) as never} />);
    expect(container.querySelector('img')!.getAttribute('src')).toBe('https://x/a.jpg');
    const ours = '/api/card-receipts/files/img_1797990000000_0123456789abcdef01234567.jpg';
    rerender(<Thumb e={exp('a', { receiptUrl: ours }) as never} />);
    expect(container.querySelector('img')!.getAttribute('src')).toBe(`${ours}?w=240`);
    rerender(<Thumb e={exp('a', { receiptUrl: 'https://x/a.pdf' }) as never} />);
    expect(screen.getByLabelText('PDF receipt')).toBeTruthy();
    rerender(<Thumb e={exp('a', { lostReason: 'Dropped it' }) as never} />);
    expect(screen.getByLabelText('Lost receipt').className).toContain('is-lost');
    rerender(<Thumb e={exp('a') as never} />);
    expect(screen.getByLabelText('No receipt yet').className).toContain('is-none');
  });
});

describe('ApprovalChips', () => {
  const chips = [{ key: 'accounting', label: 'Accounting', done: true, by: 'Maria' }, { key: 'second', label: 'Manager or Admin', done: false, by: '' }];
  it('lists who approved and who is still to', () => {
    render(<ApprovalChips e={exp('a', { status: 'waiting', chips }) as never} />);
    expect(screen.getByText('Accounting ✓ Maria')).toBeTruthy();
    expect(screen.getByText('Manager or Admin — waiting')).toBeTruthy();
  });
  it('draws nothing for a draft or when there are none', () => {
    const { container } = render(<ApprovalChips e={exp('a', { status: 'draft', chips }) as never} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('ExpenseStatus', () => {
  it('shows the approvals under a waiting receipt, in short on the phone-width line', () => {
    const chips = [{ key: 'accounting', label: 'Accounting', done: true, by: 'Maria' }, { key: 'second', label: 'Manager or Admin', done: false, by: '' }];
    render(<ExpenseStatus e={exp('a', { status: 'waiting', chips }) as never} categories={categories as never} />);
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    expect(screen.getByText('Accounting ✓ Maria · Manager or Admin — waiting')).toBeTruthy();
    expect(screen.getByText('Acct ✓ · Mgr –')).toBeTruthy();
  });
  it('shows the tags: lost, no receipt (with its reason as the hint), recurring and an open question', () => {
    render(<ExpenseStatus categories={categories as never} e={exp('a', {
      lostReason: 'Dropped it', recurring: true,
      noReceipt: { label: 'Auto-pay', detail: 'Monthly' },
      ask: { toName: 'Jeremy Ford', at: new Date().toISOString(), answeredAt: null }
    }) as never} />);
    expect(screen.getByText('Lost receipt')).toBeTruthy();
    expect(screen.getByText('Recurring')).toBeTruthy();
    expect(screen.getByText('No receipt · Auto-pay').getAttribute('title')).toBe('Auto-pay: Monthly');
    expect(screen.getByText(/Asked Jeremy/)).toBeTruthy();
  });
  it('a no-receipt mark with no detail uses just its label as the hint', () => {
    render(<ExpenseStatus categories={categories as never} e={exp('a', { noReceipt: { label: 'Auto-pay', detail: '' } }) as never} />);
    expect(screen.getByText('No receipt · Auto-pay').getAttribute('title')).toBe('Auto-pay');
  });
  it('a sent-back receipt shows the comment and who said it', () => {
    render(<ExpenseStatus categories={categories as never} e={exp('a', { status: 'sent_back', sentBack: { comment: 'Wrong card', byName: 'Maria' } }) as never} />);
    expect(screen.getAllByText('“Wrong card” · Maria').length).toBeGreaterThan(0);
  });
});

describe('ExpenseList on a computer', () => {
  it('shows a row per receipt with its date, merchant, category, amount and status, and the totals under them', () => {
    draw([exp('a'), exp('b', { cents: 15000, category: '' })]);
    const row = screen.getByText('Shell a').closest('tr')!;
    expect(within(row).getByText('11-03-2026')).toBeTruthy();
    expect(within(row).getByText('Fuel')).toBeTruthy();
    expect(within(row).getByText('$41.50')).toBeTruthy();
    expect(screen.getByText('Not picked')).toBeTruthy();
    expect(screen.getByText('$150.00').getAttribute('title')).toBe('$150 or more');
    expect(screen.getByText('2 expenses')).toBeTruthy();
    expect(screen.getByText('$83.00')).toBeTruthy();
  });
  it('says "1 expense" for one', () => {
    draw([exp('a')], { shownCount: 1 });
    expect(screen.getByText('1 expense')).toBeTruthy();
  });
  it('a row, and its date button, open the receipt; the date button does not open it twice', () => {
    const onOpen = draw([exp('a')]);
    fireEvent.click(screen.getByText('Shell a'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Open Shell a \$41\.50/ }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
  it('shows the cardholder, branch and card only when asked', () => {
    draw([exp('a')], { showHolder: true });
    expect(screen.getByText('Maria Lopez')).toBeTruthy();
    expect(screen.getByText('Seattle')).toBeTruthy();
    expect(screen.getByText('MARI92069')).toBeTruthy();
    cleanup();
    draw([exp('a')]);
    expect(screen.queryByText('Maria Lopez')).toBeNull();
  });
  it('a holder with no name or branch still draws', () => {
    draw([exp('a', { holderName: '', location: '' })], { showHolder: true });
    expect(screen.getByText('?')).toBeTruthy();
  });
  it('tags a statement row by its kind', () => {
    draw([exp('a', { statementKind: 'fee' })]);
    expect(screen.getByText('Fee')).toBeTruthy();
  });
  it('a receipt a bank line answers is green, with the reason in its hint; a missing one says the receipt is still to come', () => {
    draw([exp('a', { onStatement: true }), exp('b', { onStatement: true, status: 'missing' }), exp('c', { onStatement: false }), exp('d')]);
    const tr = (m: string) => screen.getByText(m).closest('tr')!;
    expect(tr('Shell a').className).toContain('is-ok');
    expect(tr('Shell a').getAttribute('title')).toBe('Matched with a line on the statement');
    expect(tr('Shell b').getAttribute('title')).toBe('On the bank report, receipt still to upload');
    expect(tr('Shell c').className).not.toContain('is-ok');
    expect(tr('Shell d').getAttribute('title')).toBeNull();
  });
  it('hands a phone to the cards', () => {
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    draw([exp('a')], { isPhone: true, today: '2026-11-03' });
    expect(document.querySelector('table')).toBeNull();
    expect(screen.getByText('Shell a')).toBeTruthy();
  });
});

describe('ticking and the row menu', () => {
  const selection = (selected: string[], selectable: (e: { id: string }) => boolean = () => true) => ({
    selected: new Set(selected), onToggle: vi.fn(), allShown: false, onToggleAll: vi.fn(), active: false, selectable: selectable as never
  });

  it('shows a box per selectable row and one for all, ticking without opening the receipt', () => {
    const sel = selection(['a'], (e) => e.id !== 'b');
    const onOpen = draw([exp('a'), exp('b')], { selection: sel });
    expect((screen.getByRole('checkbox', { name: /Select Shell a/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: /Select Shell b/ })).toBeNull();
    expect(screen.getByText('Shell a').closest('tr')!.className).toContain('is-ticked');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select Shell a/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shown' }));
    expect(sel.onToggle).toHaveBeenCalledWith('a');
    expect(sel.onToggleAll).toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a row’s ⋯ lists its actions, and a row with none shows no menu', () => {
    const run = vi.fn();
    const onOpen = draw([exp('a'), exp('b')], { rowActions: (e: { id: string }) => (e.id === 'a' ? [{ key: 'void', label: 'Void receipt', onClick: run }] : []) });
    expect(screen.getAllByRole('button', { name: /Actions for/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Shell a $41.50' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Void receipt' }));
    expect(run).toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
});
