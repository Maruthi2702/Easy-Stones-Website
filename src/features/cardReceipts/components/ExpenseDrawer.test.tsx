// @vitest-environment jsdom
// The opened receipt's Activity: the expense's own "added" line says who made it; the fixed "added the receipt" line is only for a record without one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ExpenseDrawer from './ExpenseDrawer';
import type { Category, Expense } from '../types';

const categories = [] as unknown as Category[];
const missingRow = (over: Partial<Expense> = {}): Expense => ({
  id: 'e', userId: 'u1', holderName: 'Vikram', cardId: 'c', cardLabel: 'VIKR8842', location: 'Atlanta', holderRole: 'sales_rep', issuer: 'encore',
  date: '2026-11-27', merchant: 'AMAZON RETA* RJ9FA74V3', cents: 15000, category: '', subcategory: '', receiptUrl: '', lostReason: '', status: 'missing',
  approval: null, secondApproval: null, ask: null, voided: null, mine: false, canDecide: false, recurring: false, attendees: [],
  createdAt: '2026-11-28T18:02:00Z', updatedAt: '2026-11-28T18:02:00Z',
  history: [{ at: '2026-11-28T18:02:00Z', by: 'Karunakar', action: 'added', changes: 'Missing receipt: Encore charge ENC-1' }], ...over
}) as unknown as Expense;

const draw = (e: Expense, extra: Partial<React.ComponentProps<typeof ExpenseDrawer>> = {}) => render(<ExpenseDrawer expense={e} categories={categories} canEdit={false} canVoid={false} onEdit={vi.fn()} onVoid={vi.fn()}
  onApprove={vi.fn()} onAnswer={vi.fn()} onSendBack={vi.fn()} onReturn={vi.fn()} onAsk={vi.fn()} onWithdrawAsk={vi.fn()} onReopen={vi.fn()} onRemind={vi.fn()}
  onFillDetails={vi.fn()} onClose={vi.fn()} {...extra} />);

afterEach(cleanup);

describe('ExpenseDrawer receipt photo', () => {
  it('does not loop when the browser already has the photo (an already-complete image)', () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    draw(missingRow({ receiptUrl: '/api/card-receipts/files/a.jpg', status: 'waiting' }));
    expect(document.querySelector('.ccr-receipt-img')?.className).not.toContain('is-loading');
    expect(errors).not.toHaveBeenCalled();
    complete.mockRestore(); width.mockRestore(); errors.mockRestore();
  });
  const withPhoto = (url = '/api/card-receipts/files/a.jpg') => missingRow({ receiptUrl: url, status: 'waiting' });
  it('holds a grey box in the photo\'s place until it has loaded, then shows it', () => {
    draw(withPhoto());
    const button = document.querySelector('.ccr-receipt-img') as HTMLElement;
    expect(button.className).toContain('is-loading');
    const img = document.querySelector('.ccr-receipt-img img') as HTMLImageElement;
    expect(img.getAttribute('fetchpriority')).toBe('high');
    fireEvent.load(img);
    expect(button.className).not.toContain('is-loading');
  });
  it('says so when the photo cannot be loaded', () => {
    draw(withPhoto());
    fireEvent.error(document.querySelector('.ccr-receipt-img img') as HTMLImageElement);
    expect(document.querySelector('.ccr-receipt-img')?.className).toContain('is-failed');
    expect(screen.getByText(/Couldn.t load the photo/)).toBeTruthy();
  });
  it('starts the next receipt on the grey box again, not on the last one\'s photo', () => {
    const { rerender } = draw(withPhoto('/api/card-receipts/files/a.jpg'));
    fireEvent.load(document.querySelector('.ccr-receipt-img img') as HTMLImageElement);
    expect(document.querySelector('.ccr-receipt-img')?.className).not.toContain('is-loading');
    rerender(<ExpenseDrawer expense={{ ...withPhoto('/api/card-receipts/files/b.jpg'), id: 'f' }} categories={categories} canEdit={false} canVoid={false} onEdit={vi.fn()} onVoid={vi.fn()}
      onApprove={vi.fn()} onAnswer={vi.fn()} onSendBack={vi.fn()} onReturn={vi.fn()} onAsk={vi.fn()} onWithdrawAsk={vi.fn()} onReopen={vi.fn()} onRemind={vi.fn()}
      onFillDetails={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector('.ccr-receipt-img')?.className).toContain('is-loading');
  });
});

describe('ExpenseDrawer activity', () => {
  it('a row the statement check made says who made it once, and never that the cardholder added a receipt', () => {
    draw(missingRow());
    const text = document.body.textContent || '';
    expect(text).toContain('Karunakar added');
    expect(text).toContain('Activity · 1');
    expect(text).not.toContain('added the receipt');
  });

  it('a record with no "added" line in its history still gets the fixed one', () => {
    draw(missingRow({ history: [] }));
    const text = document.body.textContent || '';
    expect(text).toContain('Vikram added the receipt');
    expect(text).toContain('Activity · 1');
  });
});

describe('ExpenseDrawer previous / next', () => {
  it('shows the place and both arrows, and calls the handlers', () => {
    const onPrev = vi.fn(); const onNext = vi.fn();
    draw(missingRow(), { nav: { position: 3, total: 12, onPrev, onNext } });
    expect(screen.getByText('3 of 12')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next receipt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous receipt' }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it('greys out the arrow with nowhere to go, and shows no arrows for a list of one', () => {
    draw(missingRow(), { nav: { position: 1, total: 12, onNext: vi.fn() } });
    expect((screen.getByRole('button', { name: 'Previous receipt' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Next receipt' }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    draw(missingRow(), { nav: { position: 1, total: 1 } });
    expect(screen.queryByRole('group', { name: 'Receipts' })).toBeNull();
  });

  it('moves on ↓ / J and back on ↑ / K, but not while typing, with a pop-up over it, or without arrows', () => {
    const onPrev = vi.fn(); const onNext = vi.fn();
    const { unmount } = draw(missingRow(), { nav: { position: 2, total: 5, onPrev, onNext } });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(onNext).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    fireEvent.keyDown(document.body, { key: 'K' });
    expect(onPrev).toHaveBeenCalledTimes(2);
    const box = document.createElement('textarea'); document.body.appendChild(box);
    fireEvent.keyDown(box, { key: 'j' });
    expect(onNext).toHaveBeenCalledTimes(2);
    unmount();
    const paused = draw(missingRow(), { nav: { position: 2, total: 5, onPrev, onNext }, navPaused: true });
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onNext).toHaveBeenCalledTimes(2);
    paused.unmount();
    draw(missingRow());
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onNext).toHaveBeenCalledTimes(2);
  });
});
