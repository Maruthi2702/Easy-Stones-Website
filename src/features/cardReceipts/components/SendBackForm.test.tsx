// @vitest-environment jsdom
// Send back…: a quick reason alone is enough, Other or no reason needs the comment, and a refusal is shown with what was typed kept.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SendBackForm from './SendBackForm';

const expense = { id: 'e1', holderName: 'Maria Lopez', merchant: 'SHELL OIL', cents: 4150, date: '2026-11-26' };
afterEach(() => { cleanup(); });
const draw = (onSendBack: (c: string, r: string) => Promise<unknown>) => {
  render(<SendBackForm expense={expense as never} onSendBack={onSendBack} onClose={() => {}} />);
};
const comment = () => document.querySelector('#ccr-sendback-comment') as HTMLTextAreaElement;
const pick = async (label: string) => {
  fireEvent.click(document.querySelector('#ccr-sendback-reason') as HTMLElement);
  fireEvent.click(await screen.findByText(label));
};

describe('SendBackForm', () => {
  it('asks for a comment when nothing is picked, then sends it trimmed', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    expect(comment().placeholder).toMatch(/Which customer/);
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    expect((await screen.findAllByText(/Pick a reason or say why/)).length).toBeGreaterThan(0);
    expect(run).not.toHaveBeenCalled();
    fireEvent.change(comment(), { target: { value: '  Wrong customer  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('Wrong customer', ''));
  });

  it('takes a quick reason alone, makes the comment optional, and still needs one for Other', async () => {
    const run = vi.fn(async () => ({}));
    draw(run);
    await pick('Wrong category');
    expect(comment().placeholder).toMatch(/Optional/);
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(run).toHaveBeenCalledWith('', 'category'));
    cleanup();
    const other = vi.fn(async () => ({}));
    draw(other);
    await pick('Other');
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    expect((await screen.findAllByText(/Pick a reason or say why/)).length).toBeGreaterThan(0);
    expect(other).not.toHaveBeenCalled();
  });

  it('shows the server refusal and keeps what was typed', async () => {
    draw(async () => { throw new Error('Already sent back'); });
    fireEvent.change(comment(), { target: { value: 'Missing note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    expect(await screen.findByText('Already sent back')).toBeTruthy();
    expect(comment().value).toBe('Missing note');
  });
});
