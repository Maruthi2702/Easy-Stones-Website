// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import CardsPanel, { clearCardsCache } from './CardsPanel';
beforeEach(() => clearCardsCache());

vi.mock('../cardReceiptsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../cardReceiptsApi')>()),
  listCards: async () => ({
    cards: [
      { _id: 'c1', userId: 'u1', label: 'ABHI92001', issuer: 'amex', lastDigits: '92001', active: true, amexName: 'ABHINAV C MEDURI', location: '' },
      { _id: 'c2', userId: 'u1', label: 'ABHI9902', issuer: 'encore', lastDigits: '9902', active: true, amexName: 'ABHINAV MEDURI', location: '' },
      { _id: 'c3', userId: 'u2', label: 'SURY93001', issuer: 'amex', lastDigits: '93001', active: true, amexName: '', location: '' }
    ],
    people: [
      { id: 'u1', name: 'Abhinav Meduri', role: 'sales_rep', location: 'Atlanta', active: true },
      { id: 'u2', name: 'Surya Somepalli', role: 'sales_rep', location: 'Atlanta', active: true }
    ]
  })
}));

afterEach(cleanup);

describe('Company cards', () => {
  it('shows a person’s Amex and Encore cards together in one row', async () => {
    render(<CardsPanel canManage={false} onSaved={() => {}} />);
    const holder = await screen.findByText('Abhinav Meduri');
    const row = holder.closest('tr')!;
    expect(within(row).getByText('ABHI92001')).toBeTruthy();
    expect(within(row).getByText('ABHI9902')).toBeTruthy();
    expect(row.textContent).toMatch(/Encore ···9902/);
    expect(screen.getAllByText('Abhinav Meduri')).toHaveLength(1);
    expect(screen.getAllByRole('row')).toHaveLength(3); // header + two people
  });
});

describe('asked to find a card from the tie-out strip (2026-12-11)', () => {
  it('searches for the card, opens its form with Manage cards, and says it took the ask', async () => {
    const onFocused = vi.fn();
    render(<CardsPanel canManage onSaved={() => {}} focus={{ cardId: 'c3', label: 'SURY93001', n: 1 }} onFocused={onFocused} />);
    await vi.waitFor(() => expect(onFocused).toHaveBeenCalledTimes(1));
    // Only the card asked for is listed.
    await vi.waitFor(() => expect(screen.queryByText('Abhinav Meduri')).toBeNull());
    expect(screen.getAllByText('SURY93001').length).toBeGreaterThan(0);
  });
  it('without Manage cards it only finds the card', async () => {
    const onFocused = vi.fn();
    render(<CardsPanel canManage={false} onSaved={() => {}} focus={{ cardId: 'c3', label: 'SURY93001', n: 1 }} onFocused={onFocused} />);
    await vi.waitFor(() => expect(onFocused).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(screen.queryByText('Abhinav Meduri')).toBeNull());
  });
});

