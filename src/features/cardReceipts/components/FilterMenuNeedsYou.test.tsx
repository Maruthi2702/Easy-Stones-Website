// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FilterMenu from './FilterMenu';
import NeedsYou from './NeedsYou';
import type { Expense } from '../types';

afterEach(cleanup);

const choices = [
  { value: 'all', label: 'All banks', count: 1200 },
  { value: 'amex', label: 'Amex', dot: 'ok' },
  { value: 'encore', label: 'Encore' }
];

describe('FilterMenu', () => {
  it('shows just the label when nothing narrows it, and "Label: choice" once something does', () => {
    const { rerender } = render(<FilterMenu label="Bank" value="all" choices={choices} onChange={() => undefined} clearTo="all" />);
    expect(screen.getByRole('button', { name: /^Bank/ }).textContent).toBe('Bank');
    rerender(<FilterMenu label="Bank" value="amex" choices={choices} onChange={() => undefined} clearTo="all" />);
    expect(screen.getByRole('button', { name: /Bank:/ }).textContent).toContain('Amex');
  });

  it('always says "Label: choice" when there is no clear value, falling back to the raw value', () => {
    render(<FilterMenu label="Bank" value="mystery" choices={choices} onChange={() => undefined} />);
    expect(screen.getByRole('button', { name: /Bank:/ }).textContent).toContain('mystery');
    expect(screen.queryByLabelText('Clear Bank filter')).toBeNull();
  });

  it('picks a choice, closes, and marks the current one', () => {
    const onChange = vi.fn();
    render(<FilterMenu label="Bank" value="amex" choices={choices} onChange={onChange} clearTo="all" />);
    fireEvent.click(screen.getByRole('button', { name: /Bank:/ }));
    const list = screen.getByRole('listbox', { name: 'Bank' });
    expect(list).toBeTruthy();
    expect(screen.getByRole('option', { name: /Amex/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('1,200')).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: /Encore/ }));
    expect(onChange).toHaveBeenCalledWith('encore');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('clears with the ✕ by click and by keyboard without opening the list', () => {
    const onChange = vi.fn();
    render(<FilterMenu label="Bank" value="amex" choices={choices} onChange={onChange} clearTo="all" />);
    const x = screen.getByLabelText('Clear Bank filter');
    fireEvent.click(x);
    fireEvent.keyDown(x, { key: 'Enter' });
    fireEvent.keyDown(x, { key: ' ' });
    fireEvent.keyDown(x, { key: 'a' });
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenCalledWith('all');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes on Esc and on a click elsewhere, but not on a click inside', () => {
    render(<div><span data-testid="out">out</span><FilterMenu label="Bank" value="all" choices={choices} onChange={() => undefined} clearTo="all" /></div>);
    const open = () => fireEvent.click(screen.getByRole('button', { name: /^Bank/ }));
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    open();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('listbox'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId('out'));
    expect(screen.queryByRole('listbox')).toBeNull();
    open();
    fireEvent.touchStart(screen.getByTestId('out'));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('searches its list, says when nothing matches, and starts empty each time it opens', () => {
    render(<FilterMenu label="Bank" value="all" choices={choices} onChange={() => undefined} clearTo="all" searchable align="right" />);
    const btn = screen.getByRole('button', { name: /^Bank/ });
    fireEvent.click(btn);
    const box = screen.getByLabelText('Search Bank') as HTMLInputElement;
    fireEvent.change(box, { target: { value: ' enc ' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches')).toBeTruthy();
    fireEvent.click(btn); // close
    fireEvent.click(btn); // reopen
    expect((screen.getByLabelText('Search Bank') as HTMLInputElement).value).toBe('');
    expect(document.querySelector('.ccr-pop.right')).toBeTruthy();
  });
});

const exp = (over: Partial<Expense>): Expense => ({
  id: 'e1', userId: 'u1', holderName: 'Mia', cardId: 'MIA12345', cardLabel: 'Amex', location: 'Seattle', issuer: 'amex',
  date: '2026-11-03', merchant: 'Costco', cents: 12345, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null,
  category: '', subcategory: '', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: '', lostReason: '', status: 'missing', approval: null, sentBack: null, voided: null,
  createdAt: '', updatedAt: '', history: [], mine: true, canDecide: false, ...over
} as Expense);

describe('NeedsYou', () => {
  it('renders nothing for an empty to-do', () => {
    const { container } = render(<NeedsYou todo={[]} categories={[]} expanded={false} onToggle={() => undefined} onOpen={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });

  it('lists each one with the right button and total, and opens it from the row, the key and the button', () => {
    const onOpen = vi.fn();
    const todo = [exp({ id: 'a', status: 'missing', cents: 1000 }), exp({ id: 'b', status: 'draft', merchant: 'Shell', cents: 500 }), exp({ id: 'c', status: 'sent_back', merchant: 'Lowes', cents: 250 })];
    render(<NeedsYou todo={todo} categories={[]} expanded={false} onToggle={() => undefined} onOpen={onOpen} />);
    expect(screen.getByText(/From earlier months · 3/)).toBeTruthy();
    expect(screen.getByText('$17.50')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload receipt' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Finish it' })).toHaveLength(2);
    expect(screen.getByText(/Missing receipt ·/)).toBeTruthy();
    expect(screen.getByText(/Sent back ·/)).toBeTruthy();
    expect(screen.getByText(/Draft ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Upload receipt' }));
    expect(onOpen).toHaveBeenLastCalledWith(todo[0]);
    const rows = document.querySelectorAll('.ccr-pr');
    fireEvent.click(rows[1]!);
    expect(onOpen).toHaveBeenLastCalledWith(todo[1]);
    fireEvent.keyDown(rows[2]!, { key: 'Enter' });
    expect(onOpen).toHaveBeenLastCalledWith(todo[2]);
    fireEvent.keyDown(rows[2]!, { key: ' ' });
    fireEvent.keyDown(rows[2]!, { key: 'x' });
    expect(onOpen).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('shows the first few with a Show all / Show fewer toggle', () => {
    const onToggle = vi.fn();
    const todo = Array.from({ length: 9 }, (_, i) => exp({ id: `x${i}`, merchant: `M${i}` }));
    const { rerender } = render(<NeedsYou todo={todo} categories={[]} expanded={false} onToggle={onToggle} onOpen={() => undefined} />);
    expect(document.querySelectorAll('.ccr-pr')).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    expect(onToggle).toHaveBeenCalled();
    rerender(<NeedsYou todo={todo} categories={[]} expanded onToggle={onToggle} onOpen={() => undefined} />);
    expect(document.querySelectorAll('.ccr-pr')).toHaveLength(9);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeTruthy();
  });
});
