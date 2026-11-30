// @vitest-environment jsdom
// The opened receipt's Activity: the expense's own "added" line says who made it; the fixed "added the receipt" line is only for a record without one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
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

const draw = (e: Expense) => render(<ExpenseDrawer expense={e} categories={categories} canEdit={false} canVoid={false} onEdit={vi.fn()} onVoid={vi.fn()}
  onApprove={vi.fn()} onAnswer={vi.fn()} onSendBack={vi.fn()} onReturn={vi.fn()} onAsk={vi.fn()} onWithdrawAsk={vi.fn()} onReopen={vi.fn()} onRemind={vi.fn()}
  onFillDetails={vi.fn()} onClose={vi.fn()} />);

afterEach(cleanup);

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
