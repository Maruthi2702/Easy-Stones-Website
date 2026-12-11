// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/customerOptions', () => ({ useCustomerOptions: () => ({ options: [], loading: false }) }));
const { default: NoReceiptForm } = await import('./NoReceiptForm');

const reasons = [
  { id: 'r1', name: 'recurring_subscription', label: 'Recurring subscription', order: 0, active: true, needsDetail: false },
  { id: 'r2', name: 'other', label: 'Other', order: 1, active: true, needsDetail: true }
];
const categories = [{ _id: 'c1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }];
const expense = (id: string, over = {}) => ({
  id, userId: 'u1', holderName: 'Maria Lopez', cardId: 'c', cardLabel: 'MARI1', location: 'Seattle', issuer: 'amex', date: '2026-11-03', merchant: `ADOBE ${id}`, cents: 5999,
  subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '', subcategory: '', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '', lostReason: '', status: 'missing', approval: null, sentBack: null, voided: null, createdAt: '', updatedAt: '', history: [], mine: false, canDecide: false, ...over
});

afterEach(() => { cleanup(); });

const draw = (list = [expense('a')]) => {
  const onMark = vi.fn(async () => ({}));
  const onClose = vi.fn();
  render(<NoReceiptForm expenses={list as never} categories={categories as never} loadReasons={async () => reasons} onMark={onMark} onClose={onClose} />);
  return { onMark, onClose };
};

describe('No receipt needed form', () => {
  it('names the charge and asks nothing of the cardholder', async () => {
    draw();
    expect(await screen.findByText(/ADOBE a, \$59\.99/)).toBeTruthy();
    expect(screen.getByText(/no file asked/)).toBeTruthy();
  });

  it('will not save without a reason and a category, and says what is missing', async () => {
    const { onMark } = draw();
    await screen.findByText(/ADOBE a/);
    fireEvent.click(screen.getByRole('button', { name: 'Mark no receipt needed' }));
    expect(await screen.findAllByText(/Choose a reason/)).not.toHaveLength(0);
    expect(screen.getAllByText(/Choose a category/).length).toBeGreaterThan(0);
    expect(onMark).not.toHaveBeenCalled();
  });

  it('says how many a bulk mark covers and offers them as one', async () => {
    draw([expense('a'), expense('b')]);
    expect(await screen.findByText(/2 charges, \$119\.98 in all/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark 2' })).toBeTruthy());
  });
});
