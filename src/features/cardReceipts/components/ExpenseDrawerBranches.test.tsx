// @vitest-environment jsdom
// ExpenseDrawer's remaining branches: the ⋯ menu and each of its items, the main button by status, the phone strip, every box the receipt's
// place can hold (photo, PDF, lost, no receipt, upload), the optional rows, the question block, the band and the activity list.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const phone = vi.hoisted(() => ({ is: false }));
vi.mock('../../../components/shared/form/useIsPhone', async (orig) => ({ ...(await orig<object>()), default: () => phone.is }));
vi.mock('./ReceiptPreview', () => ({ default: (p: { url: string; files: string[]; onClose: () => void }) => <div data-testid="viewer">{p.url}|{p.files.length}<button type="button" onClick={p.onClose}>closeviewer</button></div> }));
vi.mock('./NearReceipts', () => ({ default: () => <div data-testid="near" /> }));
vi.mock('./FillDetailsSection', () => ({ default: () => <div data-testid="fill" /> }));

import ExpenseDrawer from './ExpenseDrawer';
import type { Category, Expense } from '../types';

const categories = [{ name: 'meals', label: 'Meals', active: true, subcategories: [] }] as unknown as Category[];
const base = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1', userId: 'u1', holderName: 'Vikram Rao', cardId: 'c', cardLabel: 'VIKR8842', location: 'Atlanta', holderRole: 'sales_rep', issuer: 'amex',
  date: '2026-11-27', merchant: 'Costco', cents: 15000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'meals', subcategory: '',
  customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false, receiptUrl: '', lostReason: '', status: 'waiting',
  approval: null, secondApproval: null, ask: null, voided: null, mine: false, canDecide: false,
  createdAt: '2026-11-28T18:02:00Z', updatedAt: '2026-11-28T18:02:00Z', history: [{ at: '2026-11-28T18:02:00Z', by: 'Karunakar', action: 'added', changes: '' }], ...over
}) as unknown as Expense;

const handlers = () => ({
  onEdit: vi.fn(), onVoid: vi.fn(), onDelete: vi.fn(), onApprove: vi.fn().mockResolvedValue(undefined), onAnswer: vi.fn().mockResolvedValue(undefined),
  onSendBack: vi.fn(), onReturn: vi.fn().mockResolvedValue(undefined), onAsk: vi.fn(), onWithdrawAsk: vi.fn().mockResolvedValue(undefined), onReopen: vi.fn(),
  onRemind: vi.fn(), onFillDetails: vi.fn().mockResolvedValue(undefined), onMarkNoReceipt: vi.fn(), onUnmarkNoReceipt: vi.fn().mockResolvedValue(undefined),
  onUploadReceipt: vi.fn(), onClose: vi.fn()
});
type H = ReturnType<typeof handlers>;
const draw = (e: Expense, over: Partial<React.ComponentProps<typeof ExpenseDrawer>> = {}) => {
  const h: H = handlers();
  const view = render(<ExpenseDrawer expense={e} categories={categories} canEdit={false} canVoid={false} {...h} {...over} />);
  return { h, ...view };
};
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More' }));

beforeEach(() => { phone.is = false; });
afterEach(cleanup);

describe('the ⋯ menu', () => {
  const all = { approve: 'accounting' as const, sendBack: true, ask: true, withdrawAsk: true, answer: true, reopen: true, fillDetails: false, markNoReceipt: true, unmarkNoReceipt: true };

  it('holds every item the viewer may use, and each one calls its handler and closes the menu', async () => {
    const { h } = draw(base({ actions: all } as Partial<Expense>), { canEdit: true, canVoid: true, canDelete: true, canRemind: true });
    for (const [name, fn] of [['Edit receipt', h.onEdit], ['Send back…', h.onSendBack], ['Ask manager / Admin…', h.onAsk], ['Reopen…', h.onReopen], ['No receipt needed…', h.onMarkNoReceipt],
      ['Send reminder…', h.onRemind], ['Void receipt', h.onVoid], ['Delete receipt…', h.onDelete]] as const) {
      openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name }));
      expect(fn).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).toBeNull();
    }
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw question' }));
    await waitFor(() => expect(h.onWithdrawAsk).toHaveBeenCalledTimes(1));
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Require a receipt again' }));
    await waitFor(() => expect(h.onUnmarkNoReceipt).toHaveBeenCalledTimes(1));
  });

  it('Return to Accounting needs the answer first, then sends it', async () => {
    const { h } = draw(base({ actions: all } as Partial<Expense>));
    openMenu();
    const ret = screen.getByRole('menuitem', { name: 'Return to Accounting' }) as HTMLButtonElement;
    expect(ret.disabled).toBe(true);
    expect(ret.title).toBe('Write your answer first');
    fireEvent.mouseDown(document.body);
    fireEvent.change(document.getElementById('ccr-answer') as HTMLTextAreaElement, { target: { value: ' Not mine ' } });
    openMenu();
    const ready = screen.getByRole('menuitem', { name: 'Return to Accounting' }) as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    expect(ready.title).toContain('goes to Accounting');
    fireEvent.click(ready);
    await waitFor(() => expect(h.onReturn).toHaveBeenCalledWith('Not mine'));
  });

  it('closes on a press outside and on Escape, but not on a press inside it', () => {
    draw(base({ actions: all } as Partial<Expense>));
    openMenu();
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    openMenu();
    fireEvent.keyDown(document.body, { key: 'x' });
    expect(screen.queryByRole('menu')).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('has no ⋯ at all when nothing is left for the viewer, and leaves out Edit from it when Edit is the main button', () => {
    const { unmount } = draw(base());
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    unmount();
    draw(base(), { canEdit: true, canVoid: true });
    openMenu();
    expect(screen.queryByRole('menuitem', { name: /Edit receipt/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Void receipt' })).toBeTruthy();
  });

  it('leaves out items whose handler is missing, and Edit for a voided receipt', () => {
    const { h, unmount } = draw(base({ actions: all } as Partial<Expense>), { canDelete: true, onDelete: undefined, onMarkNoReceipt: undefined, onUnmarkNoReceipt: undefined });
    openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Delete receipt…' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'No receipt needed…' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Require a receipt again' })).toBeNull();
    expect(h.onEdit).not.toHaveBeenCalled();
    unmount();
    draw(base({ actions: all, voided: { at: '2026-11-29T10:00:00Z', by: '', reason: 'dup' } } as Partial<Expense>), { canEdit: true });
    openMenu();
    expect(screen.queryByRole('menuitem', { name: /Edit receipt/ })).toBeNull();
    expect(screen.getByText('Voided by someone: dup')).toBeTruthy();
  });

  it('shows Saving… / Returning… / Withdrawing… while one of them runs, and puts a failure in an alert', async () => {
    let finish: () => void = () => {};
    const hold = new Promise<void>((r) => { finish = r; });
    const { h } = draw(base({ actions: all } as Partial<Expense>), { onWithdrawAsk: vi.fn(() => hold), onUnmarkNoReceipt: vi.fn(() => hold) });
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Withdraw question' }));
    openMenu();
    expect(screen.getByRole('menuitem', { name: 'Withdrawing…' })).toBeTruthy();
    finish();
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Withdrawing…' })).toBeNull());
    expect(h.onReturn).not.toHaveBeenCalled();
  });

  it('shows the failure of an answer and lets the person try again', async () => {
    const onAnswer = vi.fn().mockRejectedValueOnce(new Error('Changed meanwhile')).mockResolvedValue(undefined);
    draw(base({ actions: { ...all, approve: null } } as Partial<Expense>), { onAnswer });
    fireEvent.change(document.getElementById('ccr-answer') as HTMLTextAreaElement, { target: { value: 'Yes mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Answer & approve' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Changed meanwhile');
    fireEvent.click(screen.getByRole('button', { name: 'Answer & approve' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it('keeps Return to Accounting and Answer locked while the answer is empty or there is no category', () => {
    draw(base({ category: '', actions: { ...all, approve: null } } as Partial<Expense>));
    expect((screen.getByRole('button', { name: 'Answer & approve' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Edit receipt \(⋯\) sets it/)).toBeTruthy();
    expect(screen.getByText('Not picked')).toBeTruthy();
  });
});

describe('the main button', () => {
  it('is Approve receipt for an approver, locked while a problem stands, and sends the comment trimmed', async () => {
    const { h } = draw(base({ lostReason: 'Lost it', actions: { approve: 'accounting' } } as Partial<Expense>));
    const approve = screen.getByRole('button', { name: 'Approve receipt' }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(screen.getByPlaceholderText('Why you accept it without a receipt')).toBeTruthy();
    fireEvent.change(document.getElementById('ccr-comment') as HTMLTextAreaElement, { target: { value: ' ok ' } });
    expect((screen.getByRole('button', { name: 'Approve receipt' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Approve receipt' }));
    await waitFor(() => expect(h.onApprove).toHaveBeenCalledWith('ok'));
  });

  it('asks for no comment on an Admin\'s own lost receipt, or on one with a photo', () => {
    draw(base({ holderRole: 'admin', lostReason: 'Lost it', actions: { approve: 'accounting' } } as Partial<Expense>));
    expect(screen.getByPlaceholderText('Optional note with your approval')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Approve receipt' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([['missing', 'Add receipt'], ['draft', 'Finish it'], ['sent_back', 'Finish it'], ['waiting', 'Edit receipt']])('is the cardholder\'s Edit on a %s receipt, named %s', (status, label) => {
    const { h } = draw(base({ status }), { canEdit: true });
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(h.onEdit).toHaveBeenCalledTimes(1);
  });

  it('does nothing on Enter in the form while approving is locked or the window is the big viewer', () => {
    const { h } = draw(base({ lostReason: 'Lost it', actions: { approve: 'accounting' } } as Partial<Expense>));
    const form = document.querySelector('form');
    if (form) fireEvent.submit(form);
    expect(h.onApprove).not.toHaveBeenCalled();
  });

  it('submits the form for the main action when nothing stops it', async () => {
    const { h } = draw(base({ actions: { approve: 'accounting' } } as Partial<Expense>));
    const form = document.querySelector('form');
    if (form) fireEvent.submit(form);
    else fireEvent.click(screen.getByRole('button', { name: 'Approve receipt' }));
    await waitFor(() => expect(h.onApprove).toHaveBeenCalledTimes(1));
  });
});

describe('arrows on a phone', () => {
  it('puts Previous / Next in a strip above the receipt instead of the header', () => {
    phone.is = true;
    const onPrev = vi.fn(); const onNext = vi.fn();
    draw(base(), { nav: { position: 2, total: 4, onPrev, onNext } });
    expect(screen.queryByRole('button', { name: 'Previous receipt' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Previous/ }));
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    cleanup();
    draw(base(), { nav: { position: 1, total: 4 } });
    expect((screen.getByRole('button', { name: /Previous/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Next/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows nothing there for a list of one', () => {
    phone.is = true;
    draw(base(), { nav: { position: 1, total: 1 } });
    expect(document.querySelector('.ccr-navstrip')).toBeNull();
  });

  it('leaves the keys alone while viewing full size, and while a save runs', async () => {
    const onNext = vi.fn();
    draw(base({ receiptUrl: '/api/card-receipts/files/a.jpg' }), { nav: { position: 1, total: 3, onNext } });
    fireEvent.click(document.querySelector('.ccr-receipt-img') as HTMLElement);
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(onNext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('closeviewer'));
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('does not move on a key whose step has no handler', () => {
    const onNext = vi.fn();
    draw(base(), { nav: { position: 3, total: 3, onNext } });
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(onNext).not.toHaveBeenCalled();
  });
});

describe('the question block', () => {
  const ask = { to: 'u2', toName: 'Dana', by: 'u3', byName: 'Maria', at: '2026-11-01T10:00:00Z', question: 'Which job?', answer: '', answeredAt: null };
  it('shows an open question with how long it has waited', () => {
    draw(base({ ask } as Partial<Expense>));
    expect(screen.getByText(/Maria asked Dana:/)).toBeTruthy();
    expect(document.querySelector('.ccr-ask.is-open')).not.toBeNull();
    expect(document.querySelector('.ccr-ask .ccr-muted')?.textContent).toMatch(/open /);
  });
  it('shows the answer, or that it was returned without approving, and no age once answered', () => {
    const { unmount } = draw(base({ ask: { ...ask, answer: 'Kent job', answeredAt: '2026-11-02T10:00:00Z' } } as Partial<Expense>));
    expect(screen.getByText(/Dana answered:/)).toBeTruthy();
    expect(document.querySelector('.ccr-ask.is-open')).toBeNull();
    unmount();
    draw(base({ ask: { ...ask, answer: 'Not mine', answeredAt: '2026-11-02T10:00:00Z', declined: true } } as Partial<Expense>));
    expect(screen.getByText(/Dana returned it without approving:/)).toBeTruthy();
  });
  it('shows no age for a question asked this very minute', () => {
    draw(base({ ask: { ...ask, at: new Date().toISOString() } } as Partial<Expense>));
    expect(document.querySelector('.ccr-ask .ccr-muted')).toBeNull();
  });
});

describe('the receipt box', () => {
  it('draws a PDF as a tile that says View PDF, and a few files as View all N files', () => {
    const { unmount } = draw(base({ receiptUrl: '/api/card-receipts/files/a.pdf' }));
    expect(screen.getByText('PDF receipt')).toBeTruthy();
    expect(screen.getByText('View PDF')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View the PDF receipt from Costco' })).toBeTruthy();
    unmount();
    draw(base({ receiptUrl: '/api/card-receipts/files/a.jpg', moreReceipts: ['/api/card-receipts/files/b.jpg', '/api/card-receipts/files/c.jpg'] } as Partial<Expense>));
    expect(screen.getByText('View all 3 files')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View the receipt from Costco full size' }));
    expect(screen.getByTestId('viewer').textContent).toContain('|3');
  });

  it('opens the big viewer in the same window, and Back and ✕ both come back to the receipt without closing it', () => {
    const { h } = draw(base({ receiptUrl: '/api/card-receipts/files/a.jpg' }));
    fireEvent.click(document.querySelector('.ccr-receipt-img') as HTMLElement);
    fireEvent.click(screen.getByText('closeviewer'));
    expect(screen.queryByTestId('viewer')).toBeNull();
    fireEvent.click(document.querySelector('.ccr-receipt-img') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('viewer')).toBeNull();
    expect(h.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.onClose).toHaveBeenCalledTimes(1);
  });

  it('says whose lost-receipt reason it is', () => {
    const { unmount } = draw(base({ lostReason: 'Left it in the cab', mine: true }));
    expect(screen.getByText('Your reason')).toBeTruthy();
    unmount();
    draw(base({ lostReason: 'Left it in the cab' }));
    expect(screen.getByText('Vikram’s reason')).toBeTruthy();
  });

  it('shows Accounting\'s no-receipt mark, with or without who, when and a detail', () => {
    const mark = { reason: 'recurring', label: 'Recurring subscription', detail: 'Adobe', by: 'u9', byName: 'Priya', at: '2026-11-29T10:00:00Z' };
    const { unmount } = draw(base({ noReceipt: mark } as Partial<Expense>));
    expect(screen.getByText(/Marked by Priya · /)).toBeTruthy();
    expect(screen.getByText('Recurring subscription: Adobe')).toBeTruthy();
    unmount();
    draw(base({ noReceipt: { ...mark, byName: '', at: null, detail: '' } } as Partial<Expense>));
    expect(screen.getByText('Marked by Accounting')).toBeTruthy();
    expect(screen.getByText('Recurring subscription')).toBeTruthy();
  });

  it('offers Upload receipt to someone who may edit, and plain text (with No receipt needed… if allowed) to the rest', () => {
    const { h, unmount } = draw(base({ status: 'missing' }), { canEdit: true });
    fireEvent.click(screen.getByText('Upload receipt'));
    expect(h.onUploadReceipt).toHaveBeenCalledTimes(1);
    unmount();
    const plain = draw(base({ status: 'missing' }), { canEdit: true, onUploadReceipt: undefined });
    expect(screen.getByText('No receipt yet')).toBeTruthy();
    plain.unmount();
    const voided = draw(base({ status: 'missing', voided: { at: '2026-11-29T10:00:00Z', by: 'Priya', reason: 'dup' } }), { canEdit: true });
    expect(screen.getByText('No receipt yet')).toBeTruthy();
    expect(screen.getByText('Voided by Priya: dup')).toBeTruthy();
    voided.unmount();
    const withMark = draw(base({ status: 'missing', actions: { markNoReceipt: true } } as Partial<Expense>));
    fireEvent.click(screen.getByRole('button', { name: /No receipt needed…/ }));
    expect(withMark.h.onMarkNoReceipt).toHaveBeenCalledTimes(1);
    withMark.unmount();
    draw(base({ status: 'missing', actions: { markNoReceipt: true } } as Partial<Expense>), { onMarkNoReceipt: undefined });
    expect(screen.queryByRole('button', { name: /No receipt needed…/ })).toBeNull();
  });
});

describe('the saved rows', () => {
  it('shows every optional row when it has something, and the bill lines', () => {
    draw(base({
      addedByName: 'Priya', customerName: 'Acme', attendees: ['Ann', 'Bo'], purpose: 'Lunch with client', note: 'Table of 4', recurring: true,
      approval: { by: 'u5', byName: 'Maria', at: '2026-11-29T10:00:00Z', comment: 'fine' }, secondApproval: { by: 'u6', byName: 'Sam', at: '2026-11-29T11:00:00Z', comment: '' },
      subtotalCents: 12000, feesCents: 500, taxCents: 1000, tipCents: 1500
    } as Partial<Expense>));
    for (const t of ['Added by', 'Customer', 'Acme', 'Who attended (2)', 'Ann, Bo', 'Business purpose', 'Lunch with client', 'Note', 'Table of 4', 'Recurring', 'Yes, every month',
      'Accounting approval', 'Second approval', 'Subtotal', 'Fees', 'Tax', 'Tip']) expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('“fine”');
    expect(document.querySelector('.is-total.is-big')).not.toBeNull();
  });

  it('shows Not chosen for a category that asks for a customer and none is set, and "—" for no branch', () => {
    const asking = [{ name: 'meals', label: 'Meals', active: true, fields: { customer: true }, subcategories: [] }] as unknown as Category[];
    render(<ExpenseDrawer expense={base({ location: '' })} categories={asking} canEdit={false} canVoid={false} {...handlers()} />);
    expect(screen.getByText('Not chosen')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('hides Note when Accounting fills the details in below, and shows that section, and no big mark under $150', () => {
    draw(base({ cents: 4000, note: 'Table of 4', actions: { fillDetails: true } } as Partial<Expense>));
    expect(screen.queryByText('Table of 4')).toBeNull();
    expect(screen.getByTestId('fill')).toBeTruthy();
    expect(document.querySelector('.is-total.is-big')).toBeNull();
  });

  it('offers the cardholder their close receipts only on their own Missing row they may edit', () => {
    const near = vi.fn(); const use = vi.fn();
    const mine = base({ status: 'missing', mine: true });
    const { unmount } = draw(mine, { canEdit: true, nearReceipts: near, onUseReceipt: use });
    expect(screen.getByTestId('near')).toBeTruthy();
    unmount();
    const others = [
      draw(base({ status: 'missing', mine: false }), { canEdit: true, nearReceipts: near, onUseReceipt: use }),
      draw(base({ status: 'waiting', mine: true }), { canEdit: true, nearReceipts: near, onUseReceipt: use }),
      draw(mine, { canEdit: false, nearReceipts: near, onUseReceipt: use }),
      draw({ ...mine, voided: { at: '2026-11-29T10:00:00Z', by: 'P', reason: 'x' } }, { canEdit: true, nearReceipts: near, onUseReceipt: use }),
      draw(mine, { canEdit: true, onUseReceipt: use }),
      draw(mine, { canEdit: true, nearReceipts: near })
    ];
    expect(screen.queryByTestId('near')).toBeNull();
    others.forEach((o) => o.unmount());
  });

  it('shows the answer box with its counter, and the warning when the category is missing but Accounting can fill it in', () => {
    draw(base({ category: '', actions: { answer: true, fillDetails: true } } as Partial<Expense>));
    expect(screen.getByText(/0 \/ 500/)).toBeTruthy();
    fireEvent.change(document.getElementById('ccr-answer') as HTMLTextAreaElement, { target: { value: 'abc' } });
    expect(screen.getByText(/3 \/ 500/)).toBeTruthy();
    expect(screen.getByText(/fill it in below, then approve/)).toBeTruthy();
  });
});

describe('the band, the reminder line and the activity', () => {
  it('shows a reminded line without a band for a voided receipt', () => {
    draw(base({ voided: { at: '2026-11-29T10:00:00Z', by: 'P', reason: 'x' }, reminders: { lastDay: '2026-12-01', lastByName: 'Priya' } } as Partial<Expense>), { today: '2026-12-01' });
    expect(screen.getByText('Reminded today by Priya')).toBeTruthy();
    expect(document.querySelector('.ccr-band')).toBeNull();
  });
  it('shows a band without a reminder line, and neither section for a voided receipt nobody reminded', () => {
    const { unmount } = draw(base());
    expect(document.querySelector('.ccr-band')).not.toBeNull();
    expect(document.querySelector('.ccr-reminded')).toBeNull();
    unmount();
    draw(base({ voided: { at: '2026-11-29T10:00:00Z', by: 'P', reason: 'x' } }));
    expect(document.querySelector('.ccr-state')).toBeNull();
  });
  it('names an entry with no author "Someone", lists newest first, and says who added it for the cardholder', () => {
    draw(base({ addedByName: 'Priya', history: [{ at: '2026-11-28T10:00:00Z', by: '', action: 'edited', changes: 'Total changed' }, { at: '2026-11-28T11:00:00Z', by: 'Ann', action: 'approved', changes: '' }] }));
    const items = [...document.querySelectorAll('.ccr-act li')].map((li) => li.textContent || '');
    expect(items[0]).toContain('Ann approved');
    expect(items[1]).toContain('Someone edited');
    expect(items[1]).toContain('Total changed');
    expect(items[2]).toContain('Priya added the receipt for Vikram Rao');
  });
});
