// @vitest-environment jsdom
// Void and Delete receipt (one at a time): a reason is required, it is trimmed, a refusal from the server is shown and the form
// stays open so what was typed isn't lost. Void keeps the receipt in the history; Delete removes it for good (a copy is kept).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import VoidExpenseForm from './VoidExpenseForm';
import DeleteExpenseForm from './DeleteExpenseForm';

const expense = { id: 'e1', merchant: 'SHELL OIL', cents: 4150, date: '2026-11-26' };
afterEach(() => { cleanup(); });

describe.each([
  { name: 'Void', Form: VoidExpenseForm, prop: 'onVoid', button: 'Void expense', missing: /why it’s being voided/, field: '#ccr-void-reason' },
  { name: 'Delete', Form: DeleteExpenseForm, prop: 'onDelete', button: 'Delete receipt', missing: /why it’s being deleted/, field: '#ccr-delete-reason' }
] as const)('$name receipt form', ({ Form, prop, button, missing, field }) => {
  const draw = (run: (reason: string) => Promise<unknown>) => {
    const onClose = vi.fn();
    const Any = Form as unknown as (p: Record<string, unknown>) => React.ReactElement;
    render(<Any expense={expense} {...{ [prop]: run }} onClose={onClose} />);
    return { onClose };
  };

  it('names the receipt it is about, with its amount and day', () => {
    draw(async () => ({}));
    expect(screen.getByText(/SHELL OIL, \$41\.50 on 11-26-2026/)).toBeTruthy();
  });

  it('will not go ahead without a reason, and says so', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect((await screen.findAllByText(missing)).length).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('a reason of only spaces is no reason', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    fireEvent.change(document.querySelector(field)!, { target: { value: '    ' } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect((await screen.findAllByText(missing)).length).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('sends the reason trimmed', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    fireEvent.change(document.querySelector(field)!, { target: { value: '  Uploaded twice  ' } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('Uploaded twice'));
  });

  it('shows the server\'s refusal and keeps what was typed', async () => {
    const run = vi.fn(async () => { throw new Error('A charge on a bank statement can’t be removed'); });
    draw(run);
    fireEvent.change(document.querySelector(field)!, { target: { value: 'Mistake' } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/can’t be removed/);
    expect((document.querySelector(field) as HTMLTextAreaElement).value).toBe('Mistake');
  });
});

describe('what each one promises', () => {
  it('Void says it stays in the history; Delete says it is removed for good with a copy kept', () => {
    render(<VoidExpenseForm expense={expense as never} onVoid={async () => ({})} onClose={() => {}} />);
    expect(screen.getByText(/stays in the list’s history, marked voided/)).toBeTruthy();
    cleanup();
    render(<DeleteExpenseForm expense={expense as never} onDelete={async () => ({})} onClose={() => {}} />);
    expect(screen.getByText(/removed from every list for good/)).toBeTruthy();
    expect(screen.getByText(/A copy is kept with your name and the reason/)).toBeTruthy();
  });
});
