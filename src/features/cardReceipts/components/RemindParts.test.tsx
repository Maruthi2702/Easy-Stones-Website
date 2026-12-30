// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Avatar, Chip, ExtraRow, GroupRow, HowCard, Ico, Outcome, ReceiptCard } from './RemindParts';
import type { Expense, RemindResult } from '../types';

afterEach(cleanup);

const exp = (over: Partial<Expense>): Expense => ({
  id: 'e1', holderName: 'Mia Ray', location: 'Seattle', date: '2026-11-03', merchant: 'Costco', cents: 12345, status: 'missing', ...over
} as Expense);

describe('Avatar and Ico', () => {
  it('draws initials sized to the avatar and an svg for each icon', () => {
    const { container } = render(<><Avatar name="Mia Ray" /><Avatar name="Zed" size={40} /><Ico name="alert" /><Ico name="search" size={20} /></>);
    const avs = container.querySelectorAll('.ccr-rm-av');
    expect(avs[0]!.textContent).toBe('MR');
    expect((avs[1] as HTMLElement).style.width).toBe('40px');
    expect(container.querySelectorAll('svg')).toHaveLength(2);
  });
});

describe('ReceiptCard', () => {
  const now = new Date('2026-11-10T12:00:00');
  it('describes one receipt: merchant, holder, branch, amount, age and status', () => {
    render(<ReceiptCard expenses={[exp({})]} now={now} />);
    expect(screen.getByText('Costco')).toBeTruthy();
    expect(screen.getByText('Mia Ray · Seattle')).toBeTruthy();
    expect(screen.getByText('$123.45')).toBeTruthy();
  });

  it('describes several: count, total, statuses, oldest and how many need a second approval', () => {
    render(<ReceiptCard now={now} expenses={[exp({ id: 'a', cents: 20000 }), exp({ id: 'b', cents: 5000, status: 'draft', date: '2026-11-08' })]} />);
    expect(screen.getByText('2 receipts')).toBeTruthy();
    expect(screen.getByText('$250.00')).toBeTruthy();
    expect(screen.getByText(/Oldest 7 days/)).toBeTruthy();
    expect(screen.getByText(/1 needs a second approval/)).toBeTruthy();
  });

  it('says "need" for several, follows each receipt’s own limit, and drops the line when none need one', () => {
    const { unmount } = render(<ReceiptCard now={now} expenses={[exp({ id: 'a', cents: 20000 }), exp({ id: 'b', cents: 30000 })]} />);
    expect(screen.getByText(/2 need a second approval/)).toBeTruthy();
    unmount();
    // A $500 limit on the $300 receipt: only the $200 one under a $150 limit counts.
    const again = render(<ReceiptCard now={now} expenses={[exp({ id: 'a', cents: 20000 }), exp({ id: 'b', cents: 30000, secondLimitCents: 50000 })]} />);
    expect(screen.getByText(/1 needs a second approval/)).toBeTruthy();
    again.unmount();
    render(<ReceiptCard now={now} expenses={[exp({ id: 'a', cents: 100, date: '2026-11-10' }), exp({ id: 'b', cents: 100, date: '2026-11-10' })]} />);
    expect(screen.queryByText(/second approval/)).toBeNull();
  });
});

describe('Chip', () => {
  it('shows both ways with no contact info, hides the missing way with it, and takes the person out', () => {
    const onOut = vi.fn();
    const { container, rerender } = render(<Chip id="p1" name="Mia Ray" out={false} onOut={onOut} onBack={() => undefined} />);
    expect(container.querySelectorAll('.ccr-rm-chip-ways svg')).toHaveLength(2);
    rerender(<Chip id="p1" name="Mia Ray" contact={{ p1: { email: true, phone: false } }} out={false} onOut={onOut} onBack={() => undefined} />);
    expect(container.querySelectorAll('.ccr-rm-chip-ways svg')).toHaveLength(1);
    rerender(<Chip id="p1" name="Mia Ray" contact={{ p1: { email: false, phone: true } }} out={false} onOut={onOut} onBack={() => undefined} />);
    expect(container.querySelectorAll('.ccr-rm-chip-ways svg')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Take Mia Ray out'));
    expect(onOut).toHaveBeenCalled();
  });

  it('shows a struck-out name with Add back when out', () => {
    const onBack = vi.fn();
    render(<Chip id="p1" name="Mia Ray" out onOut={() => undefined} onBack={onBack} />);
    expect(document.querySelector('s')!.textContent).toBe('Mia Ray');
    fireEvent.click(screen.getByLabelText('Add Mia Ray back'));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('GroupRow', () => {
  const noop = () => undefined;
  const group = (n: number, self = false) => ({ names: Array.from({ length: n }, (_, i) => `P${i}`), ids: Array.from({ length: n }, (_, i) => `id${i}`), self });

  it('is a plain unticked row with one line of names, and toggles on', () => {
    const onToggle = vi.fn();
    render(<GroupRow title="Managers" checked={false} group={group(2)} out={new Set()} onToggle={onToggle} onOut={noop} onBack={noop} />);
    expect(screen.getByText('P0, P1')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Managers'));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('is empty-noted with no group yet', () => {
    const { container } = render(<GroupRow title="Managers" checked={false} group={undefined} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(container.querySelector('.ccr-rm-row-names')!.textContent).toBe('');
  });

  it('greys out a group with nobody, and says "that is you" when only the sender', () => {
    const { rerender } = render(<GroupRow title="Managers" checked group={{ names: [], ids: [], self: false }} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(screen.getByText('Nobody')).toBeTruthy();
    expect((screen.getByLabelText('Managers') as HTMLInputElement).disabled).toBe(true);
    rerender(<GroupRow title="Managers" checked group={{ names: [], ids: [], self: true }} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(screen.getByText(/That’s you, so it’s skipped/)).toBeTruthy();
  });

  it('notes the sender is skipped when others are in the group', () => {
    render(<GroupRow title="Managers" checked={false} group={group(1, true)} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(screen.getByText(/P0 \(you’re skipped\)/)).toBeTruthy();
  });

  it('ticked: shows chips with a count, and a count of those still in when some are out', () => {
    const onOut = vi.fn(); const onBack = vi.fn(); const onToggle = vi.fn();
    const { rerender } = render(<GroupRow title="Managers" checked group={group(2)} out={new Set()} onToggle={onToggle} onOut={onOut} onBack={onBack} />);
    expect(screen.getByText('2 people')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Take P0 out'));
    expect(onOut).toHaveBeenCalledWith('id0');
    fireEvent.click(screen.getByLabelText('Managers'));
    expect(onToggle).toHaveBeenCalledWith(false);
    rerender(<GroupRow title="Managers" checked group={group(2)} out={new Set(['id1'])} onToggle={onToggle} onOut={onOut} onBack={onBack} />);
    expect(screen.getByText('1 of 2 people')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Add P1 back'));
    expect(onBack).toHaveBeenCalledWith('id1');
    rerender(<GroupRow title="Managers" checked group={group(1)} out={new Set()} onToggle={onToggle} onOut={onOut} onBack={onBack} />);
    expect(screen.getByText('1 person')).toBeTruthy();
  });

  it('shows the first six chips and a +N more button that shows the rest', () => {
    render(<GroupRow title="Everyone" checked group={group(9)} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(document.querySelectorAll('.ccr-rm-chip')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: '+3 more' }));
    expect(document.querySelectorAll('.ccr-rm-chip')).toHaveLength(9);
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it('falls back to the id when a name is missing', () => {
    render(<GroupRow title="X" checked group={{ ids: ['a', 'b'], names: ['Only A'], self: false }} out={new Set()} onToggle={noop} onOut={noop} onBack={noop} />);
    expect(screen.getByLabelText('Take b out')).toBeTruthy();
  });
});

describe('ExtraRow', () => {
  it('lists added people, removes one, and offers Add someone only while the form is closed', () => {
    const onRemove = vi.fn(); const onAdd = vi.fn();
    const people = [{ id: 'p1', name: 'Mia Ray', email: true, phone: false }];
    const { rerender } = render(<ExtraRow people={people} onRemove={onRemove} onAdd={onAdd} addOpen={false} />);
    expect(screen.getByText('1 person')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Take Mia Ray out'));
    expect(onRemove).toHaveBeenCalledWith('p1');
    fireEvent.click(screen.getByRole('button', { name: /Add someone/ }));
    expect(onAdd).toHaveBeenCalled();
    rerender(<ExtraRow people={[...people, { id: 'p2', name: 'Zed', email: false, phone: true }]} onRemove={onRemove} onAdd={onAdd} addOpen />);
    expect(screen.getByText('2 people')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add someone/ })).toBeNull();
    rerender(<ExtraRow people={[]} onRemove={onRemove} onAdd={onAdd} addOpen />);
    expect(screen.queryByText('Also send to')).toBeNull();
  });
});

describe('HowCard', () => {
  it('shows its subtitle only when it has one and reports the tick', () => {
    const onChange = vi.fn();
    const { rerender } = render(<HowCard icon="mail" title="Email" sub="3 of 4 can be reached" checked={false} onChange={onChange} />);
    expect(screen.getByText('3 of 4 can be reached')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Email'));
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<HowCard icon="phone" title="Phone" sub="" checked onChange={onChange} />);
    expect(document.querySelector('.ccr-rm-how-sub')).toBeNull();
    expect(document.querySelector('.ccr-rm-how.is-on')).toBeTruthy();
  });
});

describe('Outcome', () => {
  const base: RemindResult = { sent: { people: 0, receipts: 0 }, skipped: [], noPhone: [], noEmail: [] };

  it('says nothing was sent and offers to choose again', () => {
    const onAgain = vi.fn();
    render(<Outcome result={base} email push onAgain={onAgain} />);
    expect(screen.getByText('Nothing was sent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose who again' }));
    expect(onAgain).toHaveBeenCalled();
  });

  it('says who was reminded, the copy line, how each was reached and what is missing', () => {
    render(<Outcome email push onAgain={() => undefined} result={{
      ...base, sent: { people: 2, receipts: 1 }, copied: true,
      reached: [
        { id: 'a', name: 'Ann Lee', label: 'Cardholder', email: true, phone: false },
        { id: 'b', name: 'Bob Roe', label: 'Manager', email: false, phone: true }
      ]
    }} />);
    expect(screen.getByText('2 people reminded about 1 receipt')).toBeTruthy();
    expect(screen.getByText('A copy of the email went to you.')).toBeTruthy();
    expect(screen.getByText('No phone with the app')).toBeTruthy();
    expect(screen.getByText('No email address')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose who again' })).toBeNull();
  });

  it('does not warn about a way that was not asked for', () => {
    render(<Outcome email={false} push={false} onAgain={() => undefined} result={{
      ...base, sent: { people: 1, receipts: 2 },
      reached: [{ id: 'a', name: 'Ann Lee', label: 'Cardholder', email: false, phone: false }]
    }} />);
    expect(screen.getByText('1 person reminded about 2 receipts')).toBeTruthy();
    expect(screen.queryByText('No email address')).toBeNull();
    expect(screen.queryByText('No phone with the app')).toBeNull();
  });

  it('lists each skipped receipt with its reason, using a default name when blank', () => {
    render(<Outcome email push onAgain={() => undefined} result={{ ...base, skipped: [{ id: '1', merchant: 'Costco', reason: 'Already reminded today' }, { id: '2', merchant: '', reason: 'Approved' }] }} />);
    expect(screen.getByText('Skipped 2')).toBeTruthy();
    expect(screen.getByText('Costco')).toBeTruthy();
    expect(screen.getByText('A receipt')).toBeTruthy();
    expect(screen.getByText(/Already reminded today/)).toBeTruthy();
  });

  it('adds the no-phone, no-email and no-contact notes when nobody was reached individually', () => {
    render(<Outcome email push onAgain={() => undefined} result={{ ...base, noPhone: ['Ann'], noEmail: ['Bob'], noContact: ['Cy'] }} />);
    expect(screen.getByText(/No phone with the app: Ann \(email only\)/)).toBeTruthy();
    expect(screen.getByText(/No email address: Bob \(phone only\)/)).toBeTruthy();
    expect(screen.getByText(/Couldn’t be reached.*Cy/)).toBeTruthy();
  });

  it('leaves those two notes off when the reached list already says it', () => {
    render(<Outcome email push onAgain={() => undefined} result={{
      ...base, sent: { people: 1, receipts: 1 }, noPhone: ['Ann'], noEmail: ['Bob'],
      reached: [{ id: 'a', name: 'Ann Lee', label: 'x', email: true, phone: true }]
    }} />);
    expect(screen.queryByText(/email only/)).toBeNull();
    expect(screen.queryByText(/phone only/)).toBeNull();
  });
});
