// @vitest-environment jsdom
// Admin → Receipt Categories: list, add (with sub-categories), edit, hide / show, reorder (menu and drag) and delete (moving the
// expenses first when some use it) — each action behind its own switch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ReceiptCategoriesPage from './ReceiptCategoriesPage';
import * as api from '../cardReceiptsApi';

vi.mock('../cardReceiptsApi', () => ({
  listCategories: vi.fn(), addCategory: vi.fn(), editCategory: vi.fn(), reorderCategories: vi.fn(), categoryUses: vi.fn(), deleteCategory: vi.fn(),
  noReceiptReasons: vi.fn(), addNoReceiptReason: vi.fn(), changeNoReceiptReason: vi.fn(), reorderNoReceiptReasons: vi.fn()
}));
const m = vi.mocked(api);

const none = { customer: false, note: false, recurring: false };
const cat = (id: string, label: string, over: Record<string, unknown> = {}) => ({ _id: id, name: id, label, order: 1, active: true, fields: none, subcategories: [], ...over });
const all = { permissions: ['add_receipt_categories', 'edit_receipt_categories', 'reorder_receipt_categories', 'delete_receipt_categories'] };

beforeEach(() => {
  m.noReceiptReasons.mockResolvedValue({ reasons: [] });
  m.listCategories.mockResolvedValue({ categories: [
    cat('gas', 'Gas', { fields: { customer: true, note: false, recurring: false }, subcategories: [
      { name: 'car', label: 'Car', active: true, isDefault: true, fields: none }, { name: 'van', label: 'Van', active: true, isDefault: false, fields: none }] }),
    cat('lunch', 'Customer Lunch', { fields: { customer: true, note: true, recurring: false } }),
    cat('old', 'Old', { active: false })
  ] } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const menu = async (name: string, item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};
const names = () => Array.from(document.querySelectorAll('.ccr-cat-row:not(.is-head) > span > b')).map((b) => b.textContent);

describe('ReceiptCategoriesPage', () => {
  it('lists categories with what each asks for, its types and whether it is hidden', async () => {
    render(<ReceiptCategoriesPage currentUser={all} />);
    expect(await screen.findByText('Customer Lunch')).toBeTruthy();
    expect(screen.getByText('Car (default) · Van')).toBeTruthy();
    expect(screen.getAllByText('Customer required').length).toBe(2);
    expect(screen.getByText('Note required')).toBeTruthy();
    expect(screen.getAllByText('Hidden').length).toBeGreaterThan(0);
  });

  it('shows a load error and an empty list', async () => {
    m.listCategories.mockRejectedValue(new Error('Boom'));
    render(<ReceiptCategoriesPage currentUser={all} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Boom/);
    cleanup();
    m.listCategories.mockResolvedValue({ categories: [] });
    render(<ReceiptCategoriesPage currentUser={all} />);
    expect(await screen.findByText('No categories yet')).toBeTruthy();
  });

  it('with no switches there is no Add, no menu and nothing to drag', async () => {
    render(<ReceiptCategoriesPage currentUser={{ permissions: [] }} sidebarToggle={<i data-testid="tg" />} />);
    await screen.findByText('Customer Lunch');
    expect(screen.getByTestId('tg')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add category/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for Gas/ })).toBeNull();
    expect(document.querySelector('.ccr-cat-row[draggable="true"]')).toBeNull();
  });

  it('adds a category with a sub-category, refusing a blank or repeated name first', async () => {
    m.addCategory.mockResolvedValue({ category: cat('fuel', 'Fuel') } as never);
    render(<ReceiptCategoriesPage currentUser={all} />);
    await screen.findByText('Customer Lunch');
    fireEvent.click(screen.getByRole('button', { name: /Add category/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    expect((await screen.findAllByText('Enter a name')).length).toBeGreaterThan(0);
    fireEvent.change(document.querySelector('#ccr-cat-name')!, { target: { value: 'gas' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    expect((await screen.findAllByText('That name is already on the list')).length).toBeGreaterThan(0);
    expect(m.addCategory).not.toHaveBeenCalled();

    fireEvent.change(document.querySelector('#ccr-cat-name')!, { target: { value: 'Fuel' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Note/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Add a sub-category/ }));
    fireEvent.change(within(dialog).getByLabelText('Sub-category 1 name'), { target: { value: ' Truck ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    await waitFor(() => expect(m.addCategory).toHaveBeenCalled());
    const body = m.addCategory.mock.calls[0]![0] as { label: string; fields: Record<string, boolean>; subcategories: { label: string; isDefault: boolean }[] };
    expect(body.label).toBe('Fuel');
    expect(body.fields.note).toBe(true);
    expect(body.subcategories).toMatchObject([{ label: 'Truck', isDefault: true }]);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Fuel added');
  });

  it('edits the sub-categories: move, hide, default and remove from view', async () => {
    m.editCategory.mockResolvedValue({ category: cat('gas', 'Gas') } as never);
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Gas', 'Edit');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move Car down' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide Car' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show Car' }));
    fireEvent.click(within(dialog).getAllByRole('radio')[0]!);
    fireEvent.click(within(dialog).getAllByRole('checkbox', { name: /Select customer/ })[0]!);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(m.editCategory).toHaveBeenCalled());
    const [id, body] = m.editCategory.mock.calls[0]! as [string, { subcategories: { label: string; isDefault: boolean; fields: { customer: boolean } }[] }];
    expect(id).toBe('gas');
    expect(body.subcategories.map((s) => s.label)).toEqual(['Van', 'Car']);
    expect(body.subcategories[0]!.isDefault).toBe(true);
    expect(body.subcategories[0]!.fields.customer).toBe(true);
  });

  it('keeps Save changes off until something is changed, and shows a server refusal', async () => {
    m.editCategory.mockRejectedValue(new Error('Server said no'));
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Customer Lunch', 'Edit');
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(document.querySelector('#ccr-cat-name')!, { target: { value: 'Client Lunch' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect((await screen.findAllByRole('alert')).some((a) => /Server said no/.test(a.textContent || ''))).toBe(true);
  });

  it('hides and shows a category, and reports a failure', async () => {
    m.editCategory.mockResolvedValueOnce({ category: cat('lunch', 'Customer Lunch', { active: false }) } as never);
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Customer Lunch', 'Hide');
    await waitFor(() => expect(m.editCategory).toHaveBeenCalledWith('lunch', expect.objectContaining({ active: false })));
    expect((await screen.findByRole('status')).textContent).toBe('Customer Lunch hidden');
    m.editCategory.mockRejectedValueOnce(new Error('No luck'));
    await menu('Old', 'Show');
    expect((await screen.findByRole('alert')).textContent).toMatch(/No luck/);
  });

  it('reorders from the menu and saves the order; a failure puts it back', async () => {
    m.reorderCategories.mockResolvedValueOnce({ categories: [cat('lunch', 'Customer Lunch'), cat('gas', 'Gas'), cat('old', 'Old')] } as never);
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Gas', 'Move down');
    await waitFor(() => expect(m.reorderCategories).toHaveBeenCalledWith(['lunch', 'gas', 'old']));
    await waitFor(() => expect(names()).toEqual(['Customer Lunch', 'Gas', 'Old']));
    expect((await screen.findByRole('status')).textContent).toBe('Order saved');

    m.reorderCategories.mockRejectedValueOnce(new Error('Order not saved'));
    await menu('Old', 'Move up');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Order not saved/);
    expect(names()).toEqual(['Customer Lunch', 'Gas', 'Old']);
  });

  it('reorders by dragging one row onto another', async () => {
    m.reorderCategories.mockResolvedValue({ categories: [cat('lunch', 'Customer Lunch'), cat('gas', 'Gas'), cat('old', 'Old')] } as never);
    render(<ReceiptCategoriesPage currentUser={all} />);
    await screen.findByText('Customer Lunch');
    const rows = Array.from(document.querySelectorAll('.ccr-cat-row[draggable="true"]'));
    fireEvent.dragStart(rows[0]!);
    fireEvent.dragOver(rows[1]!);
    fireEvent.drop(rows[1]!);
    await waitFor(() => expect(m.reorderCategories).toHaveBeenCalledWith(['lunch', 'gas', 'old']));
    fireEvent.dragEnd(rows[0]!);
  });

  it('drops on the same row change nothing', async () => {
    render(<ReceiptCategoriesPage currentUser={all} />);
    await screen.findByText('Customer Lunch');
    const rows = Array.from(document.querySelectorAll('.ccr-cat-row[draggable="true"]'));
    fireEvent.dragStart(rows[0]!);
    fireEvent.drop(rows[0]!);
    expect(m.reorderCategories).not.toHaveBeenCalled();
  });

  it('deletes an unused category after saying nothing uses it', async () => {
    m.categoryUses.mockResolvedValue({ uses: 0 });
    m.deleteCategory.mockResolvedValue({ deleted: true, moved: 0 });
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Customer Lunch', 'Delete…');
    expect(await screen.findByText('No expense uses it.')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete category' }));
    await waitFor(() => expect(m.deleteCategory).toHaveBeenCalledWith('lunch', undefined));
    expect((await screen.findByRole('status')).textContent).toBe('Category deleted');
    expect(names()).not.toContain('Customer Lunch');
  });

  it('a category in use is deleted only after choosing where its expenses go', async () => {
    m.categoryUses.mockResolvedValue({ uses: 3 });
    m.deleteCategory.mockResolvedValue({ deleted: true, moved: 3 });
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Customer Lunch', 'Delete…');
    expect(await screen.findByText(/3 expenses use it/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete category' }));
    expect((await screen.findAllByText('Choose where its expenses go.')).length).toBeGreaterThan(0);
    expect(m.deleteCategory).not.toHaveBeenCalled();
  });

  it('says when a category was hidden instead because approved receipts keep it, and when the uses lookup fails', async () => {
    m.categoryUses.mockResolvedValueOnce({ uses: 0 });
    m.deleteCategory.mockResolvedValue({ deleted: false, moved: 0, hidden: true, kept: 1 });
    render(<ReceiptCategoriesPage currentUser={all} />);
    await menu('Customer Lunch', 'Delete…');
    await screen.findByText('No expense uses it.');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete category' }));
    expect((await screen.findByRole('status')).textContent).toBe('Hidden, not deleted: 1 approved receipt keep it');

    m.categoryUses.mockRejectedValueOnce(new Error('Lookup failed'));
    await menu('Gas', 'Delete…');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Lookup failed/);
  });
});
