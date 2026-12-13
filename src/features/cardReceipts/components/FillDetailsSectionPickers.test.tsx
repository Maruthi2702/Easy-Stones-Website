// @vitest-environment jsdom
// "Fill in for Accounting", the pickers: choosing a category resets the type to that category's default, a category with types asks
// for one, a hidden category or type the receipt already has stays pickable (marked), and a customer is picked by search.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/customerOptions', () => ({
  useCustomerOptions: () => ({ options: [{ value: 'c1', label: 'Acme Stone', description: 'Kent', keywords: 'acme' }], loading: false })
}));
const { default: FillDetailsSection } = await import('./FillDetailsSection');

const sub = (name: string, over = {}) => ({ name, label: name, active: true, isDefault: false, order: 0, fields: {}, ...over });
const cat = (name: string, over: Record<string, unknown> = {}) =>
  ({ _id: name, name, label: name, order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [], ...over });
const categories = [
  cat('fuel', { subcategories: [sub('truck'), sub('van', { isDefault: true }), sub('old_cart', { active: false })] }),
  cat('samples', { fields: { customer: true, note: false, recurring: false } }),
  cat('retired', { active: false })
] as never;
const expense = (over = {}) => ({ id: 'e1', category: 'samples', subcategory: '', customerId: '', customerName: '', note: '', ...over }) as never;
afterEach(cleanup);

const optionTexts = async () => (await screen.findAllByRole('option')).map((o) => o.textContent?.trim());
const choose = async (id: string, name: RegExp | string) => {
  fireEvent.click(document.getElementById(id)!);
  fireEvent.click(await screen.findByRole('option', { name }));
};

describe('FillDetailsSection pickers', () => {
  it('picking a category with types asks for the type and starts on its default', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense()} categories={categories} onSave={onSave} />);
    expect(document.getElementById('ccr-fill-subcategory')).toBeNull();
    await choose('ccr-fill-category', 'fuel');
    expect(document.getElementById('ccr-fill-subcategory')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Save details/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ category: 'fuel', subcategory: 'van', customerId: '', note: '' }));
  });

  it('picking another type changes what is saved, and hidden types are not offered', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense({ category: 'fuel', subcategory: 'van' })} categories={categories} onSave={onSave} />);
    fireEvent.click(document.getElementById('ccr-fill-subcategory')!);
    expect(screen.queryByRole('option', { name: /old_cart/ })).toBeNull();
    fireEvent.click(await screen.findByRole('option', { name: 'truck' }));
    fireEvent.click(screen.getByRole('button', { name: /Save details/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ category: 'fuel', subcategory: 'truck' })));
  });

  it('keeps a hidden type the receipt already has, marked hidden', async () => {
    render(<FillDetailsSection expense={expense({ category: 'fuel', subcategory: 'old_cart' })} categories={categories} onSave={async () => ({})} />);
    fireEvent.click(document.getElementById('ccr-fill-subcategory')!);
    expect(await optionTexts()).toContain('old_cart (hidden)');
  });

  it('offers a hidden category only when the receipt already has it', async () => {
    const { unmount } = render(<FillDetailsSection expense={expense()} categories={categories} onSave={async () => ({})} />);
    fireEvent.click(document.getElementById('ccr-fill-category')!);
    expect(await optionTexts()).toContain('fuel');
    expect((await optionTexts()).some((t) => /retired/.test(t ?? ''))).toBe(false);
    unmount();
    render(<FillDetailsSection expense={expense({ category: 'retired' })} categories={categories} onSave={async () => ({})} />);
    fireEvent.click(document.getElementById('ccr-fill-category')!);
    expect(await optionTexts()).toContain('retired (hidden)');
  });

  it('picks a customer by search and saves its id', async () => {
    const onSave = vi.fn(async () => ({}));
    render(<FillDetailsSection expense={expense()} categories={categories} onSave={onSave} />);
    await choose('ccr-fill-customer', /Acme Stone/);
    fireEvent.click(screen.getByRole('button', { name: /Save details/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ category: 'samples', customerId: 'c1' })));
  });
});
