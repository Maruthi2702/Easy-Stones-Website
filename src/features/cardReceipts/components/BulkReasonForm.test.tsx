// @vitest-environment jsdom
// Void / Delete the ticked receipts with one reason. Delete needs a few words (5+), Void one; a receipt the server refuses is
// listed and the rest still go; the count and total are the ticked receipts'.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BulkReasonForm from './BulkReasonForm';

const ex = (id: string, cents: number) => ({ id, merchant: `M${id}`, cents }) as never;
afterEach(() => { cleanup(); });
const draw = (mode: 'void' | 'delete', list = [ex('a', 1000), ex('b', 2550)], onRun = vi.fn(async () => [] as string[])) => {
  render(<BulkReasonForm mode={mode} expenses={list} onRun={onRun} onClose={() => {}} />);
  return onRun;
};
const type = (v: string) => fireEvent.change(document.querySelector('#ccr-bulk-reason')!, { target: { value: v } });

describe('Bulk void / delete', () => {
  it('says how many and how much, in each mode\'s own words', () => {
    draw('void');
    expect(screen.getByText(/2 receipts, \$35\.50 in all/)).toBeTruthy();
    expect(screen.getByText(/stay in the history, marked voided/)).toBeTruthy();
    cleanup();
    draw('delete', [ex('a', 1000)]);
    expect(screen.getByText(/1 receipt, \$10\.00 in all/)).toBeTruthy();
    expect(screen.getByText(/removed from every list for good/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete 1' })).toBeTruthy();
  });

  it('Void takes a one-word reason', async () => {
    const run = draw('void');
    type('Dup');
    fireEvent.click(screen.getByRole('button', { name: 'Void 2' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('Dup'));
  });

  it('Delete refuses a reason shorter than 5 characters and accepts 5', async () => {
    const run = draw('delete');
    type('oops');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2' }));
    expect((await screen.findAllByText(/Say why they’re being deleted/)).length).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
    type('  by mistake ');
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('by mistake'));
  });

  it('lists the receipts that could not be done, with the server\'s words, and stays open', async () => {
    const run = draw('void', [ex('a', 1000), ex('b', 1000), ex('c', 1000)], vi.fn(async () => ['MB: a bank charge can’t be voided']));
    type('Test receipts');
    fireEvent.click(screen.getByRole('button', { name: 'Void 3' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/1 couldn’t be voided; the rest were:/);
    expect(alert.textContent).toMatch(/MB: a bank charge can’t be voided/);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
