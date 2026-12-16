// @vitest-environment jsdom
// Admin → Receipt Categories → No-receipt reasons: list, add, rename, hide / show and reorder, each by its own switch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import NoReceiptReasonsSection from './NoReceiptReasonsSection';
import * as api from '../cardReceiptsApi';

vi.mock('../cardReceiptsApi', () => ({
  noReceiptReasons: vi.fn(), addNoReceiptReason: vi.fn(), changeNoReceiptReason: vi.fn(), reorderNoReceiptReasons: vi.fn()
}));
const m = vi.mocked(api);

const reason = (id: string, label: string, over: Record<string, unknown> = {}) => ({ id, name: id, label, order: 1, active: true, needsDetail: false, ...over });
const all = { permissions: ['add_receipt_categories', 'edit_receipt_categories', 'reorder_receipt_categories'] };

beforeEach(() => {
  m.noReceiptReasons.mockResolvedValue({ reasons: [reason('a', 'Recurring subscription'), reason('b', 'Auto-pay', { needsDetail: true }), reason('c', 'Other', { active: false })] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const menu = async (name: string, item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

describe('NoReceiptReasonsSection', () => {
  it('lists the reasons, says which ask for details and which are hidden', async () => {
    render(<NoReceiptReasonsSection currentUser={all} />);
    expect(await screen.findByText('Recurring subscription')).toBeTruthy();
    expect(screen.getByText('Asks for details')).toBeTruthy();
    expect(screen.getAllByText('Hidden').length).toBeGreaterThan(0);
  });

  it('shows the load error', async () => {
    m.noReceiptReasons.mockRejectedValue(new Error('Not allowed'));
    render(<NoReceiptReasonsSection currentUser={all} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Not allowed/);
  });

  it('says so when there are none', async () => {
    m.noReceiptReasons.mockResolvedValue({ reasons: [] });
    render(<NoReceiptReasonsSection currentUser={all} />);
    expect(await screen.findByText('No reasons yet')).toBeTruthy();
  });

  it('without the switches there is no Add and no row menu', async () => {
    render(<NoReceiptReasonsSection currentUser={{ permissions: [] }} />);
    await screen.findByText('Recurring subscription');
    expect(screen.queryByRole('button', { name: /Add reason/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
  });

  it('adds a reason, asking for a name first', async () => {
    m.addNoReceiptReason.mockResolvedValue({ reason: reason('d', 'Bank fee', { needsDetail: true }) });
    render(<NoReceiptReasonsSection currentUser={all} />);
    await screen.findByText('Recurring subscription');
    fireEvent.click(screen.getByRole('button', { name: /Add reason/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add reason' }));
    expect((await screen.findAllByText('Enter a name')).length).toBeGreaterThan(0);
    expect(m.addNoReceiptReason).not.toHaveBeenCalled();
    fireEvent.change(document.querySelector('#ccr-reason-label')!, { target: { value: '  Bank fee ' } });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add reason' }));
    await waitFor(() => expect(m.addNoReceiptReason).toHaveBeenCalledWith({ label: 'Bank fee', needsDetail: true }));
    expect(await screen.findByText('Bank fee')).toBeTruthy();
  });

  it('shows a refusal inside the form and keeps it open', async () => {
    m.addNoReceiptReason.mockRejectedValue(new Error('Name already used'));
    render(<NoReceiptReasonsSection currentUser={all} />);
    await screen.findByText('Recurring subscription');
    fireEvent.click(screen.getByRole('button', { name: /Add reason/ }));
    fireEvent.change(await waitFor(() => document.querySelector('#ccr-reason-label')!), { target: { value: 'Auto-pay' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add reason' }));
    expect((await screen.findAllByRole('alert')).some((a) => /Name already used/.test(a.textContent || ''))).toBe(true);
  });

  it('edits a reason in place', async () => {
    m.changeNoReceiptReason.mockResolvedValue({ reason: reason('a', 'Subscriptions') });
    render(<NoReceiptReasonsSection currentUser={all} />);
    await menu('Recurring subscription', 'Edit');
    fireEvent.change(document.querySelector('#ccr-reason-label')!, { target: { value: 'Subscriptions' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(m.changeNoReceiptReason).toHaveBeenCalledWith('a', { label: 'Subscriptions', needsDetail: false }));
    expect(await screen.findByText('Subscriptions')).toBeTruthy();
  });

  it('hides a shown reason and shows a hidden one', async () => {
    m.changeNoReceiptReason.mockResolvedValueOnce({ reason: reason('a', 'Recurring subscription', { active: false }) });
    render(<NoReceiptReasonsSection currentUser={all} />);
    await menu('Recurring subscription', 'Hide');
    await waitFor(() => expect(m.changeNoReceiptReason).toHaveBeenCalledWith('a', { active: false }));
    m.changeNoReceiptReason.mockResolvedValueOnce({ reason: reason('c', 'Other') });
    await menu('Other', 'Show');
    await waitFor(() => expect(m.changeNoReceiptReason).toHaveBeenCalledWith('c', { active: true }));
  });

  it('shows the error when hiding fails', async () => {
    m.changeNoReceiptReason.mockRejectedValue(new Error('Nope'));
    render(<NoReceiptReasonsSection currentUser={all} />);
    await menu('Recurring subscription', 'Hide');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Nope/);
  });

  it('moves a reason down and saves the whole order; the first has no Move up, the last no Move down', async () => {
    m.reorderNoReceiptReasons.mockResolvedValue({ reasons: [reason('b', 'Auto-pay'), reason('a', 'Recurring subscription'), reason('c', 'Other')] });
    render(<NoReceiptReasonsSection currentUser={all} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Recurring subscription' }));
    expect(screen.queryByRole('menuitem', { name: 'Move up' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    await waitFor(() => expect(m.reorderNoReceiptReasons).toHaveBeenCalledWith(['b', 'a', 'c']));
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Other' }));
    expect(screen.queryByRole('menuitem', { name: 'Move down' })).toBeNull();
  });

  it('puts the order back and says why when saving it fails', async () => {
    m.reorderNoReceiptReasons.mockRejectedValue(new Error('Could not save order'));
    render(<NoReceiptReasonsSection currentUser={all} />);
    await menu('Auto-pay', 'Move up');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not save order/);
    const labels = Array.from(document.querySelectorAll('.ccr-cat-row b')).map((b) => b.textContent);
    expect(labels).toEqual(['Recurring subscription', 'Auto-pay', 'Other']);
  });
});
