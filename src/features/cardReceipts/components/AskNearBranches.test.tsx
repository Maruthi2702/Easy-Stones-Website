// @vitest-environment jsdom
// Ask manager / Admin and "Already uploaded this one?": the people who can't be loaded, one person asked automatically,
// a question that is too long, a refusal, and the near-receipts' Cancel and failures.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AskForm from './AskForm';
import NearReceipts, { nearEffectLine } from './NearReceipts';

afterEach(() => { cleanup(); });
const expense = { id: 'e1', holderName: 'Maria Lopez', merchant: 'SHELL OIL', cents: 4150, date: '2026-11-26' } as never;
const boss = { id: 'u1', name: 'Dana Boss', role: 'branch_manager', branch: 'Seattle' };
const q = () => document.querySelector('#ccr-ask-question') as HTMLTextAreaElement;

describe('AskForm', () => {
  it('asks the only person it can without a pick, and sends the trimmed question', async () => {
    const onAsk = vi.fn(async () => ({}));
    render(<AskForm expense={expense} loadTargets={async () => ({ people: [boss] })} onAsk={onAsk} onClose={() => {}} />);
    await waitFor(() => expect(screen.getAllByText(/Dana Boss/).length).toBeGreaterThan(0));
    fireEvent.change(q(), { target: { value: '  Is this fuel?  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await waitFor(() => expect(onAsk).toHaveBeenCalledWith('u1', 'Is this fuel?'));
  });

  it('with several people waits for a pick, lists a blank role plainly, and says what is missing', async () => {
    const onAsk = vi.fn(async () => ({}));
    render(<AskForm expense={expense} loadTargets={async () => ({ people: [boss, { id: 'u2', name: 'Eve', role: '', branch: '' }] })} onAsk={onAsk} onClose={() => {}} />);
    await waitFor(() => expect(document.querySelector('#ccr-ask-to')).toBeTruthy());
    fireEvent.change(q(), { target: { value: 'x'.repeat(3) } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect((await screen.findAllByText(/Choose who to ask/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/at least 5 characters/).length).toBeGreaterThan(0);
    fireEvent.click(document.querySelector('#ccr-ask-to') as HTMLElement);
    expect(await screen.findByText('Branch manager · Seattle')).toBeTruthy();
    expect(screen.getByText('Eve')).toBeTruthy();
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('says so when the people cannot be loaded and keeps Send locked', async () => {
    render(<AskForm expense={expense} loadTargets={async () => { throw new Error('No access'); }} onAsk={async () => ({})} onClose={() => {}} />);
    expect(await screen.findByText('No access')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Send question' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the server refusal and keeps the question', async () => {
    render(<AskForm expense={expense} loadTargets={async () => ({ people: [boss] })} onAsk={async () => { throw new Error('Already asked'); }} onClose={() => {}} />);
    await waitFor(() => expect(screen.getAllByText(/Dana Boss/).length).toBeGreaterThan(0));
    fireEvent.change(q(), { target: { value: 'Is this fuel?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByText('Already asked')).toBeTruthy();
    expect(q().value).toBe('Is this fuel?');
  });
});

const charge = { reference: 'R1', issuer: 'amex', date: '2026-11-20', cents: 5000, description: 'COSTCO' };
const near = (over = {}) => ({ id: 'r1', date: '2026-11-20', cents: 5000, merchant: 'Costco', status: 'waiting', cardLabel: '', hasReceipt: true, ...over });

describe('nearEffectLine', () => {
  it('says what picking it changes', () => {
    expect(nearEffectLine(near() as never, charge)).toBe('It answers this charge. This Missing receipt goes away.');
    expect(nearEffectLine(near({ cents: 4800, date: '2026-11-19' }) as never, charge)).toMatch(/total becomes \$50\.00 and its date becomes/);
    expect(nearEffectLine(near({ cents: 4800, status: 'approved' }) as never, charge)).toMatch(/goes back for approval/);
    expect(nearEffectLine(near({ date: '2026-11-19', status: 'approved' }) as never, charge)).not.toMatch(/approval/);
  });
});

describe('NearReceipts', () => {
  it('shows nothing when the list fails or is empty, or has no charge', async () => {
    const { container, rerender } = render(<NearReceipts missing={{ id: 'm1' } as never} load={async () => { throw new Error('x'); }} onUse={async () => ({})} />);
    await waitFor(() => expect(container.textContent).toBe(''));
    rerender(<NearReceipts missing={{ id: 'm2' } as never} load={async () => ({ charge, receipts: [] })} onUse={async () => ({})} />);
    await waitFor(() => expect(container.textContent).toBe(''));
    rerender(<NearReceipts missing={{ id: 'm3' } as never} load={async () => ({ charge: null, receipts: [near()] as never })} onUse={async () => ({})} />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('asks first, can be cancelled, shows a refusal, and names a card and an unknown status', async () => {
    const onUse = vi.fn(async () => { throw new Error('Taken already'); });
    render(<NearReceipts missing={{ id: 'm1' } as never} load={async () => ({ charge, receipts: [near({ cardLabel: 'Amex …1234' }), near({ id: 'r2', status: 'mystery' })] as never })} onUse={onUse} />);
    expect(await screen.findByText(/Waiting for approval|waiting/i)).toBeTruthy();
    expect(screen.getByText(/Amex …1234/)).toBeTruthy();
    expect(screen.getByText(/mystery/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'This is my receipt' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByRole('button', { name: 'This is my receipt' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'This is my receipt' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, use it' }));
    expect(await screen.findByText('Taken already')).toBeTruthy();
    expect(onUse).toHaveBeenCalledWith('r1');
  });
});
