// @vitest-environment jsdom
// "Which card did you pay with?" for someone with an Amex and an Encore card.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import CardToggle from './CardToggle';

afterEach(() => { cleanup(); });
const cards = [
  { _id: 'a', userId: 'u', label: 'MARU92069', issuer: 'amex', lastDigits: '92069', active: true },
  { _id: 'e', userId: 'u', label: 'MARU3992', issuer: 'encore', lastDigits: '3992', active: true }
] as never;

describe('CardToggle', () => {
  it('shows both cards by bank and ID and marks the chosen one', () => {
    render(<CardToggle cards={cards} value="e" onChange={() => {}} lastId="" />);
    const [amex, encore] = screen.getAllByRole('radio');
    expect(amex!.textContent).toMatch(/Amex.*MARU92069/);
    expect(encore!.textContent).toMatch(/Encore.*MARU3992/);
    expect(amex!.getAttribute('aria-checked')).toBe('false');
    expect(encore!.getAttribute('aria-checked')).toBe('true');
  });
  it('tapping a card chooses it', () => {
    const onChange = vi.fn();
    render(<CardToggle cards={cards} value="a" onChange={onChange} lastId="" />);
    fireEvent.click(screen.getAllByRole('radio')[1]!);
    expect(onChange).toHaveBeenCalledWith('e');
  });
  it('says which bank was used last', () => {
    render(<CardToggle cards={cards} value="a" onChange={() => {}} lastId="e" />);
    expect(screen.getByText('Last used: Encore')).toBeTruthy();
  });
  it('an error replaces the last-used line and is announced', () => {
    render(<CardToggle cards={cards} value="" onChange={() => {}} lastId="e" error="Choose the card" />);
    expect(screen.getByRole('alert').textContent).toBe('Choose the card');
    expect(screen.queryByText(/Last used/)).toBeNull();
  });
  it('a value that matches no card lifts the first', () => {
    const { container } = render(<CardToggle cards={cards} value="zzz" onChange={() => {}} lastId="" />);
    expect((container.querySelector('.ccr-tg') as HTMLElement).style.getPropertyValue('--i')).toBe('0');
  });
});
