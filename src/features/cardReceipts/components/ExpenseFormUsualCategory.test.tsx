// @vitest-environment jsdom
// Add receipt starts a known merchant on the category the person's earlier receipts from it went under (src/utils/merchantCategory.ts):
// only a new receipt, only while the category is empty, never over the reader's or the person's own, and it never blocks the form.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExpenseForm from './ExpenseForm';

vi.mock('../../../utils/attachmentFiles', () => ({ compressImage: async () => 'data:image/jpeg;base64,xx', fileToBase64: async () => 'data:application/pdf;base64,xx' }));
vi.mock('../../../api/customerOptions', () => ({ useCustomerOptions: () => ({ options: [], loading: false }) }));

const CATEGORIES = [
  { _id: 'k1', name: 'fuel', label: 'Fuel', order: 0, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] },
  { _id: 'k3', name: 'meals', label: 'Meals', order: 1, active: true, fields: { customer: false, note: false, recurring: false }, subcategories: [] }
] as never[];
const READ = { isReceipt: true, date: '2026-10-03', merchant: 'Shell', totalCents: 1000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '' };
const fileUrl = '/api/card-receipts/files/img_170000000001_aaaaaaaaaaaaaaaaaaaaaaa1.jpg';
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 8)); }); };
const photo = () => new File(['a'], 'a.jpg', { type: 'image/jpeg' });
const pick = async () => { await act(async () => { fireEvent.change(document.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [photo()] } }); }); await settle(); };

const make = (over: Record<string, unknown> = {}, read: Record<string, unknown> = {}) => {
  const usualCategories = vi.fn(async () => ({ usual: [{ key: 'shell', category: 'fuel', subcategory: '', count: 3 }] }));
  const scan = vi.fn(async (_u: unknown) => ({ scan: { ...READ, ...read } }));
  const onSave = vi.fn(async (_b: unknown) => undefined);
  const props = { cardLabel: 'MARU92069', holderName: 'Maruthi', categories: CATEGORIES, today: '2026-10-20', meId: 'u1', upload: vi.fn(async () => ({ url: fileUrl })), scan, usualCategories, onSave, onClose: vi.fn(), ...over };
  return { props, usualCategories, onSave };
};
const send = async () => { fireEvent.click(screen.getByRole('button', { name: /Send for approval/ })); await settle(); };
const HINT = /Filled in from your earlier Shell receipts/;

beforeEach(() => { URL.createObjectURL = () => 'blob:x'; Element.prototype.scrollIntoView = () => undefined; });
afterEach(cleanup);

describe('a merchant\'s usual category', () => {
  it('starts a known merchant on its usual category and says so', async () => {
    const m = make();
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await waitFor(() => expect(screen.getByText(HINT)).toBeTruthy(), { timeout: 2000 });
    await send();
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ merchant: 'Shell', category: 'fuel' });
  });

  it('leaves the category the reader chose', async () => {
    const m = make({}, { category: 'meals' });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(screen.queryByText(HINT)).toBeNull();
    await send();
    expect(m.onSave.mock.calls[0]![0]).toMatchObject({ category: 'meals' });
  });

  it('suggests nothing for a merchant with no history', async () => {
    const m = make({}, { merchant: 'Chevron' });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(screen.queryByText(/Filled in from your earlier/)).toBeNull();
  });

  it('drops its own suggestion when the merchant is changed to one with no history', async () => {
    const m = make();
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await waitFor(() => expect(screen.getByText(HINT)).toBeTruthy(), { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: /Merchant Shell/ }));
    fireEvent.change(document.getElementById('ccr-merchant') as HTMLInputElement, { target: { value: 'Chevron' } });
    await waitFor(() => expect(screen.queryByText(/Filled in from your earlier/)).toBeNull(), { timeout: 2000 });
  });

  it('is not asked for when editing a saved receipt', async () => {
    const m = make();
    const expense = { id: 'e1', status: 'waiting', date: '2026-10-03', merchant: 'Shell', cents: 1000, category: 'meals', subcategory: '', receiptUrl: fileUrl, moreReceipts: [], updatedAt: 'x' };
    render(<ExpenseForm {...(m.props as any)} expense={expense} />);
    await settle();
    expect(m.usualCategories).not.toHaveBeenCalled();
    expect(screen.queryByText(/Filled in from your earlier/)).toBeNull();
  });

  it('works as before when the answer has no list', async () => {
    const m = make({ usualCategories: vi.fn(async () => ({})) });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(screen.queryByText(/Filled in from your earlier/)).toBeNull();
    expect(screen.getByRole('button', { name: /Send for approval/ })).toBeTruthy();
  });

  it('works as before when the list cannot be loaded', async () => {
    const m = make({ usualCategories: vi.fn(async () => { throw new Error('down'); }) });
    render(<ExpenseForm {...(m.props as any)} />);
    await pick();
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(screen.queryByText(/Filled in from your earlier/)).toBeNull();
    expect(screen.getByRole('button', { name: /Send for approval/ })).toBeTruthy();
  });
});
