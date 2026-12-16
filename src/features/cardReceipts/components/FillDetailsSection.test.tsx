// @vitest-environment jsdom
// "Fill in for Accounting": an Admin's own receipt (or a statement row) waits for Accounting, who picks its category, customer
// and note here before approving. Save is off until something changes, a category that asks for a customer / note can't be saved
// without one, a category that doesn't ask sends no customer, and a refusal is shown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/customerOptions', () => ({ useCustomerOptions: () => ({ options: [{ value: 'c1', label: 'Acme Stone', description: '', keywords: '' }], loading: false }) }));
const { default: FillDetailsSection } = await import('./FillDetailsSection');

const cat = (name: string, fields: Partial<{ customer: boolean; note: boolean; recurring: boolean }> = {}) =>
  ({ _id: name, name, label: name, order: 0, active: true, fields: { customer: false, note: false, recurring: false, ...fields }, subcategories: [] });
const categories = [cat('fuel'), cat('samples', { customer: true, note: true })] as never;
const expense = (over = {}) => ({ id: 'e1', category: 'fuel', subcategory: '', customerId: '', customerName: '', note: '', ...over }) as never;
const save = () => screen.getByRole('button', { name: /Save details|Saving/ });
afterEach(() => { cleanup(); });

describe('FillDetailsSection', () => {
  it('Save details is off until something changes', () => {
    render(<FillDetailsSection expense={expense()} categories={categories} onSave={async () => ({})} />);
    expect(save().hasAttribute('disabled')).toBe(true);
    fireEvent.change(document.querySelector('#ccr-fill-note')!, { target: { value: 'Diesel' } });
    expect(save().hasAttribute('disabled')).toBe(false);
  });

  it('a category with no customer asks for none and sends the note trimmed with no customer', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense()} categories={categories} onSave={onSave} />);
    expect(document.querySelector('#ccr-fill-customer')).toBeNull();
    fireEvent.change(document.querySelector('#ccr-fill-note')!, { target: { value: '  Diesel for truck 4  ' } });
    fireEvent.click(save());
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ category: 'fuel', subcategory: '', customerId: '', note: 'Diesel for truck 4' }));
  });

  it('a category that needs a customer and a note shows both and will not save without them', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense({ category: 'samples', note: 'x' })} categories={categories} onSave={onSave} />);
    expect(document.querySelector('#ccr-fill-customer')).not.toBeNull();
    fireEvent.change(document.querySelector('#ccr-fill-note')!, { target: { value: '   ' } });
    fireEvent.click(save());
    // "Choose the customer" is also the picker's placeholder, so look for the error message itself.
    await waitFor(() => expect(document.querySelector('#ccr-fill-customer')!.closest('.fm-field')!.querySelector('.fm-error')?.textContent).toBe('Choose the customer'));
    expect(screen.getByText('This category needs a note')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a receipt already carrying its customer and note saves them', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense({ category: 'samples', customerId: 'c1', customerName: 'Acme Stone', note: 'Slabs' })} categories={categories} onSave={onSave} />);
    fireEvent.change(document.querySelector('#ccr-fill-note')!, { target: { value: 'Slabs for the Acme job' } });
    fireEvent.click(save());
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ category: 'samples', subcategory: '', customerId: 'c1', note: 'Slabs for the Acme job' }));
  });

  it('shows the server\'s refusal and lets Accounting try again', async () => {
    const onSave = vi.fn(async () => { throw new Error('Someone changed this receipt; reload it'); });
    render(<FillDetailsSection expense={expense()} categories={categories} onSave={onSave} />);
    fireEvent.change(document.querySelector('#ccr-fill-note')!, { target: { value: 'Diesel' } });
    fireEvent.click(save());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Someone changed this receipt/);
    await waitFor(() => expect(save().hasAttribute('disabled')).toBe(false));
  });

  it('a hidden category already on the receipt is still shown, marked hidden', () => {
    const hidden = [{ ...cat('old'), active: false }, cat('fuel')] as never;
    render(<FillDetailsSection expense={expense({ category: 'old' })} categories={hidden} onSave={async () => ({})} />);
    expect(screen.getByText('old (hidden)')).toBeTruthy();
  });
});
