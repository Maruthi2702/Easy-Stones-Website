// @vitest-environment jsdom
// Cards → "Cards not set up": a card that arrives without its bank is shown as Amex (the module's rule
// for a row with no bank) instead of crashing the whole Cards tab, and is set up as Amex.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import UnknownCards from './UnknownCards';
import type { UnknownCard } from './statementsApi';

const people = [{ id: 'u2', name: 'Srini Manam', role: 'sales_rep', location: 'Seattle', active: true, card: '', encoreCard: '' }];
const card = (o: Partial<UnknownCard> = {}): UnknownCard => ({
  issuer: 'amex', digits: '92473', cardMember: 'SRINI MANAM', charges: 2, cents: 5800, first: '2026-11-01', last: '2026-11-07', suggestedUserId: 'u2', ...o
});

afterEach(cleanup);

describe('UnknownCards', () => {
  it('shows a card with no bank as Amex and sets it up as Amex', async () => {
    const onSetUp = vi.fn(async () => {});
    const noBank = card({ issuer: undefined as unknown as UnknownCard['issuer'] });
    render(<UnknownCards cards={[noBank]} people={people} onSetUp={onSetUp} />);
    expect(screen.getByText('Amex')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Set up card' }));
    await waitFor(() => expect(onSetUp).toHaveBeenCalledWith('92473', 'u2', false, 'amex'));
  });

  it('keeps an Encore card on Encore', async () => {
    const onSetUp = vi.fn(async () => {});
    render(<UnknownCards cards={[card({ issuer: 'encore', digits: '8842' })]} people={people} onSetUp={onSetUp} />);
    expect(screen.getByText('Encore')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Set up card' }));
    await waitFor(() => expect(onSetUp).toHaveBeenCalledWith('8842', 'u2', false, 'encore'));
  });
});
