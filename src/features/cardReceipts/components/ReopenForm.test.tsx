// @vitest-environment jsdom
// Reopen…: an approved receipt goes back to waiting; a reason of 5–300 characters is required, is trimmed, and a refusal is shown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReopenForm from './ReopenForm';

const expense = { id: 'e1', merchant: 'SHELL OIL', cents: 4150, date: '2026-11-26' };
afterEach(() => { cleanup(); });
const draw = (onReopen: (r: string) => Promise<unknown>) => {
  render(<ReopenForm expense={expense as never} onReopen={onReopen} onClose={() => {}} />);
};
const field = () => document.querySelector('#ccr-reopen-reason') as HTMLTextAreaElement;

describe('ReopenForm', () => {
  it('names the receipt and what reopening does', () => {
    draw(async () => ({}));
    expect(screen.getByText(/SHELL OIL, \$41\.50 on 11-26-2026/)).toBeTruthy();
    expect(screen.getByText(/both approvals are cleared/)).toBeTruthy();
  });

  it('refuses a reason shorter than five characters', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    fireEvent.change(field(), { target: { value: '  ab  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reopen receipt' }));
    expect((await screen.findAllByText(/at least 5 characters/)).length).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('sends the reason trimmed', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    fireEvent.change(field(), { target: { value: '  Approved by mistake  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reopen receipt' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('Approved by mistake'));
  });

  it('shows the server refusal and keeps what was typed', async () => {
    draw(async () => { throw new Error('Already reopened'); });
    fireEvent.change(field(), { target: { value: 'Wrong category' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reopen receipt' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Already reopened/);
    expect(field().value).toBe('Wrong category');
  });

  it('counts the characters typed', () => {
    draw(async () => ({}));
    fireEvent.change(field(), { target: { value: 'abcdef' } });
    expect(screen.getByText('6 / 300')).toBeTruthy();
  });
});
