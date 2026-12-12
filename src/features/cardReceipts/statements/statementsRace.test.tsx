// @vitest-environment jsdom
// Review of 2026-11-30: a slow answer for an earlier month must not replace the month now on screen.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { clearCardsCache } from '../components/CardsPanel';
import { clearStatementsCache } from './StatementsPanel';
import { render, cleanup, act } from '@testing-library/react';
import type { StatementLine, StatementsView } from './statementsApi';

const line = (reference: string, description: string): StatementLine => ({
  reference, issuer: 'amex', date: '2026-11-05', description, cardMember: 'MARUTHI PONUGUPATI', digits: '92069', cents: 1200, kind: 'charge',
  amexCategory: '', cityState: '', cardId: 'c1', cardLabel: 'MARU92069', holderId: 'u1', holderName: 'Maruthi Ponugupati',
  expenseId: 'e1', expenseStatus: 'missing', status: 'missing'
});
const view = (description: string): StatementsView => ({
  lines: [line('r1', description)], unknownCards: [], missingNow: { count: 0, cents: 0 }, missingByBank: { amex: { count: 0, cents: 0 }, encore: { count: 0, cents: 0 } },
  imports: [], people: [], missingFrom: '2026-10-26'
} as unknown as StatementsView);

const pending = new Map<string, (v: StatementsView) => void>();
vi.mock('./statementsApi', async (orig) => ({
  ...(await orig<typeof import('./statementsApi')>()),
  loadStatements: (month: string) => new Promise<StatementsView>((resolve) => { pending.set(month, resolve); })
}));
const { default: StatementsPanel } = await import('./StatementsPanel');
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const text = () => document.body.textContent || '';
const panel = (month: string) => <StatementsPanel month={month} isPhone={false} canCards={false} onOpenCards={() => {}} onSaved={() => {}} />;

beforeEach(() => { clearStatementsCache(); clearCardsCache(); pending.clear(); window.localStorage.clear(); Element.prototype.scrollIntoView = () => {}; });
afterEach(cleanup);

describe('Statements loading', () => {
  it('shows the newest month when an older request answers last', async () => {
    const { rerender } = render(panel('2026-10'));
    await flush();
    rerender(panel('2026-11'));
    await flush();
    await act(async () => { pending.get('2026-11')!(view('NOVEMBER CHEVRON')); });
    await flush();
    expect(text()).toContain('NOVEMBER CHEVRON');
    // October's slow answer arrives after November's: it is ignored.
    await act(async () => { pending.get('2026-10')!(view('OCTOBER SHELL')); });
    await flush();
    expect(text()).toContain('NOVEMBER CHEVRON');
    expect(text()).not.toContain('OCTOBER SHELL');
  });
});
