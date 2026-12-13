// @vitest-environment jsdom
// "No receipt needed", the whole flow: pick a reason and a category, a reason that asks for details needs them, a category that asks for a
// customer / note needs them (and a customer only for one receipt at a time), several ticked receipts are marked one by one and a refusal
// is named, and the reasons that fail to load are said.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../../api/customerOptions', () => ({
  useCustomerOptions: () => ({ options: [{ value: 'cu1', label: 'Acme Stone', description: 'Kent', keywords: 'acme' }], loading: false })
}));
const { default: NoReceiptForm } = await import('./NoReceiptForm');

const reasons = [
  { id: 'r1', name: 'recurring_subscription', label: 'Recurring subscription', order: 0, active: true, needsDetail: false },
  { id: 'r2', name: 'other', label: 'Other', order: 1, active: true, needsDetail: true },
  { id: 'r3', name: 'old', label: 'Old reason', order: 2, active: false, needsDetail: false }
];
const none = { customer: false, note: false, recurring: false };
const categories = [
  { _id: 'c1', name: 'software', label: 'Software', order: 0, active: true, fields: none, subcategories: [] },
  { _id: 'c2', name: 'samples', label: 'Samples', order: 1, active: true, fields: { ...none, customer: true, note: true }, subcategories: [] },
  { _id: 'c3', name: 'gas', label: 'Gas', order: 2, active: true, fields: none, subcategories: [
    { name: 'car', label: 'Car', active: true, isDefault: true, fields: none }, { name: 'van', label: 'Van', active: true, isDefault: false, fields: none }] },
  { _id: 'c4', name: 'retired', label: 'Retired', order: 3, active: false, fields: none, subcategories: [] }
];
const expense = (id: string, over = {}) => ({
  id, userId: 'u1', merchant: `ADOBE ${id}`, cents: 5999, date: '2026-11-03', category: '', subcategory: '', customerId: '', customerName: '', note: '', ...over
});
afterEach(() => { cleanup(); });

const draw = (list = [expense('a')], load: () => Promise<typeof reasons> = async () => reasons) => {
  const onMark = vi.fn(async (_e: { id: string }, _body: Record<string, unknown>) => ({}));
  const onClose = vi.fn();
  render(<NoReceiptForm expenses={list as never} categories={categories as never} loadReasons={load as never} onMark={onMark} onClose={onClose} />);
  return { onMark, onClose };
};
const pick = async (trigger: string, option: RegExp | string) => {
  fireEvent.click(document.querySelector(trigger)!);
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const submit = (name: RegExp | string = 'Mark no receipt needed') => fireEvent.click(screen.getByRole('button', { name }));

describe('NoReceiptForm flow', () => {
  it('marks a receipt with the reason and category picked, trimming the detail', async () => {
    const { onMark, onClose } = draw();
    await screen.findByText(/ADOBE a/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /Software/);
    fireEvent.change(document.querySelector('#ccr-nr-detail')!, { target: { value: '  Monthly  ' } });
    fireEvent.change(document.querySelector('#ccr-nr-note')!, { target: { value: ' Adobe CC ' } });
    submit();
    await waitFor(() => expect(onMark).toHaveBeenCalledTimes(1));
    expect(onMark.mock.calls[0]![1]).toEqual({ reason: 'recurring_subscription', detail: 'Monthly', category: 'software', subcategory: '', customerId: '', note: 'Adobe CC' });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(1));
  });

  it('does not offer a hidden reason, and says so while the reasons load', async () => {
    draw();
    fireEvent.click(document.querySelector('#ccr-nr-reason')!);
    expect(await screen.findByRole('option', { name: /Recurring subscription/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Old reason/ })).toBeNull();
  });

  it('a reason that asks for details needs at least a few characters', async () => {
    const { onMark } = draw();
    await screen.findByText(/ADOBE a/);
    await pick('#ccr-nr-reason', /^Other/);
    await pick('#ccr-nr-category', /Software/);
    submit();
    expect((await screen.findAllByText(/Say a little more/)).length).toBeGreaterThan(0);
    expect(onMark).not.toHaveBeenCalled();
    fireEvent.change(document.querySelector('#ccr-nr-detail')!, { target: { value: 'Paid by the bank every month' } });
    submit();
    await waitFor(() => expect(onMark).toHaveBeenCalled());
  });

  it('a category that asks for a customer and a note needs both, and sends the customer', async () => {
    const { onMark } = draw();
    await screen.findByText(/ADOBE a/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /Samples/);
    submit();
    expect((await screen.findAllByText('Choose the customer')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('This category needs a note').length).toBeGreaterThan(0);
    expect(onMark).not.toHaveBeenCalled();
    await pick('#ccr-nr-customer', /Acme Stone/);
    fireEvent.change(document.querySelector('#ccr-nr-note')!, { target: { value: 'Slabs for Acme' } });
    submit();
    await waitFor(() => expect(onMark).toHaveBeenCalled());
    expect(onMark.mock.calls[0]![1]).toMatchObject({ category: 'samples', customerId: 'cu1', note: 'Slabs for Acme' });
  });

  it('a category with types picks its default type and sends it', async () => {
    const { onMark } = draw();
    await screen.findByText(/ADOBE a/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /^Gas/);
    expect(document.querySelector('#ccr-nr-subcategory')!.textContent).toMatch(/Car/);
    await pick('#ccr-nr-subcategory', /Van/);
    submit();
    await waitFor(() => expect(onMark).toHaveBeenCalled());
    expect(onMark.mock.calls[0]![1]).toMatchObject({ category: 'gas', subcategory: 'van' });
  });

  it('keeps a hidden category the receipt already has, marked hidden', async () => {
    draw([expense('a', { category: 'retired' })]);
    await screen.findByText(/ADOBE a/);
    expect(document.querySelector('#ccr-nr-category')!.textContent).toMatch(/Retired \(hidden\)/);
  });

  it('shows the server\'s refusal for one receipt and keeps the form open', async () => {
    const { onMark, onClose } = draw();
    onMark.mockRejectedValue(new Error('It already has a receipt'));
    await screen.findByText(/ADOBE a/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /Software/);
    submit();
    expect((await screen.findAllByRole('alert')).some((a) => /already has a receipt/.test(a.textContent || ''))).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('several receipts are marked one by one; the ones refused are named and the rest are counted when it closes', async () => {
    const { onMark, onClose } = draw([expense('a'), expense('b'), expense('c')]);
    onMark.mockImplementation(async (e: { id: string }) => { if (e.id === 'b') throw new Error('Already approved'); return {}; });
    await screen.findByText(/3 charges, \$179\.97 in all/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /Software/);
    submit('Mark 3');
    const alert = await screen.findByText(/1 couldn’t be marked/);
    expect(within(alert.closest('[role="alert"]') as HTMLElement).getByText(/ADOBE b \$59\.99: Already approved/)).toBeTruthy();
    expect(onMark).toHaveBeenCalledTimes(3);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(2));
  });

  it('several receipts cannot share a category that asks for a customer', async () => {
    const { onMark } = draw([expense('a'), expense('b')]);
    await screen.findByText(/2 charges, \$119\.98 in all/);
    await pick('#ccr-nr-reason', /Recurring subscription/);
    await pick('#ccr-nr-category', /Samples/);
    expect(document.querySelector('#ccr-nr-customer')).toBeNull();
    fireEvent.change(document.querySelector('#ccr-nr-note')!, { target: { value: 'x' } });
    submit('Mark 2');
    expect((await screen.findAllByText(/Mark these one at a time/)).length).toBeGreaterThan(0);
    expect(onMark).not.toHaveBeenCalled();
  });

  it('says why when the reasons cannot be loaded', async () => {
    draw([expense('a')], async () => { throw new Error('Reasons are down'); });
    expect((await screen.findAllByRole('alert')).some((a) => /Reasons are down/.test(a.textContent || ''))).toBe(true);
  });
});
