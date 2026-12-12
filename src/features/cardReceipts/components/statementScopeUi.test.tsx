// @vitest-environment jsdom
// "Statement month" in Period and the tie-out strip (2026-12-11): the calendar's second footer button opens the bank + statements list, a
// pick is told to the page, and the strip says whether the month ties out. The API is a fake.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  loadStatementChoices: vi.fn(),
  loadTieOut: vi.fn()
}));
vi.mock('../statements/statementsApi', () => api);

import PeriodField from './PeriodField';
import TieOutStrip from './TieOutStrip';

const tally = (count: number, cents: number) => ({ count, cents });
const TIE = { month: '2026-11', issuer: 'amex', period: { from: '2026-10-30', to: '2026-11-27' }, lines: 971, statement: tally(947, 41288015), inList: tally(934, 41231140),
  leftOut: tally(13, 56875), payments: tally(24, -42000000), ties: false,
  reasons: [{ status: 'missing', count: 4, cents: 21240, text: 'On a card nobody holds yet, so no Missing receipt row was made' }, { status: 'dismissed', count: 9, cents: 35635, text: 'Removed by Accounting (a Missing row that was voided or deleted)' }] };

beforeEach(() => {
  localStorage.clear();
  api.loadStatementChoices.mockResolvedValue({ issuer: 'amex', months: [{ month: '2026-11', lines: 971, from: '2026-10-30', to: '2026-11-27' }, { month: '2026-10', lines: 640, from: '2026-10-01', to: '2026-10-29' }], notOnStatement: 23 });
  api.loadTieOut.mockResolvedValue(TIE);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const field = (over: Record<string, unknown> = {}) => {
  const onStatement = vi.fn();
  render(<PeriodField month="2026-11" range={null} today="2026-12-11" onMonth={() => {}} onRange={() => {}} canStatements statement={null} onStatement={onStatement} {...over} />);
  return { onStatement };
};

describe('Period → Statement month…', () => {
  it('is a second footer button in the month calendar, only for someone with the Amex check', async () => {
    field();
    fireEvent.click(screen.getByRole('button', { name: /Period|November/ }));
    expect(await screen.findByRole('button', { name: 'Custom range…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Statement month…' })).toBeTruthy();
    cleanup();
    field({ canStatements: false });
    fireEvent.click(screen.getByRole('button', { name: /Period|November/ }));
    expect(await screen.findByRole('button', { name: 'Custom range…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Statement month…' })).toBeNull();
  });

  it('lists the bank’s statements and receipts on none yet, and tells the page the pick', async () => {
    const { onStatement } = field({ statement: { issuer: 'amex', month: '2026-11' } });
    expect(screen.getByText('Period · Statement month')).toBeTruthy();
    await screen.findByText('November 2026');
    expect(screen.getByText('Oct 30 – Nov 27')).toBeTruthy();
    expect(screen.getByText('971 lines')).toBeTruthy();
    expect(screen.getByText('23 receipts')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /October 2026/ }));
    expect(onStatement).toHaveBeenCalledWith({ issuer: 'amex', month: '2026-10' });
    fireEvent.click(screen.getByRole('radio', { name: /Not on a statement yet/ }));
    expect(onStatement).toHaveBeenLastCalledWith({ issuer: 'amex', month: 'none' });
  });

  it('“Pick a month” leaves the statement', async () => {
    const { onStatement } = field({ statement: { issuer: 'amex', month: '2026-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pick a month' }));
    expect(onStatement).toHaveBeenCalledWith(null);
  });

  it('switching the bank asks for that bank’s statements and remembers it', async () => {
    field({ statement: { issuer: 'amex', month: '2026-11' } });
    await screen.findByText('November 2026');
    fireEvent.click(screen.getByRole('radio', { name: 'Encore' }));
    await waitFor(() => expect(api.loadStatementChoices).toHaveBeenLastCalledWith('encore'));
    expect(localStorage.getItem('ccr-statements-bank')).toBe('encore');
  });
});

describe('the tie-out strip', () => {
  const strip = (props: Record<string, unknown> = {}) => {
    const onShowLines = vi.fn();
    render(<TieOutStrip scope={{ issuer: 'amex', month: '2026-11' }} variant="full" expenses={[]} refresh={0} onShowLines={onShowLines} onUpload={() => {}} {...props} />);
    return { onShowLines };
  };

  it('Statements: four tiles, the sum, and the reasons behind “Why 13?”', async () => {
    const { onShowLines } = strip();
    await screen.findByText('November 2026 statement');
    expect(screen.getByText('13 lines have no expense')).toBeTruthy();
    expect(screen.getByText('On the statement (P&L)')).toBeTruthy();
    expect(screen.getByText('934 + 13 left out = 947, plus 24 card payments = 971 lines in the statement’s file.')).toBeTruthy();
    expect(screen.queryByText('Removed by Accounting (a Missing row that was voided or deleted)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Why 13\?/ }));
    expect(screen.getByText('Removed by Accounting (a Missing row that was voided or deleted)')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show in Statements →' })[1]!);
    expect(onShowLines).toHaveBeenCalledWith('dismissed');
  });

  it('Waiting for me: one slim line, no tiles', async () => {
    strip({ variant: 'slim', waitingHere: 12 });
    await screen.findByText('November 2026 statement');
    expect(screen.queryByText('On the statement (P&L)')).toBeNull();
    expect(screen.getByText(/^12 of the 934 receipts on this statement wait for you/)).toBeTruthy();
  });

  it('says so when nothing is uploaded for the month', async () => {
    api.loadTieOut.mockResolvedValue({ ...TIE, lines: 0, statement: tally(0, 0), inList: tally(0, 0), leftOut: tally(0, 0), payments: tally(0, 0), ties: true, reasons: [], period: null });
    strip({ scope: { issuer: 'amex', month: '2026-12' } });
    await screen.findByText('No statement yet');
    expect(screen.getByRole('button', { name: 'Upload statement' })).toBeTruthy();
  });

  it('“Not on a statement yet” is worked from the list, with no request', async () => {
    strip({ scope: { issuer: 'amex', month: 'none' }, expenses: [{ cents: 2500, date: '2026-11-24', status: 'waiting' }] });
    expect(await screen.findByText('Not on a statement yet')).toBeTruthy();
    expect(screen.getByText('1 to chase')).toBeTruthy();
    expect(api.loadTieOut).not.toHaveBeenCalled();
  });
});

describe('flagging the left-out lines (2026-12-11)', () => {
  const FLAGGED = { ...TIE, leftOut: tally(2, 599), reasons: [
    { status: 'missing', count: 1, cents: 99, noHolder: true, text: 'On a card nobody holds yet, so no Missing receipt row was made' },
    { status: 'no_card', count: 1, cents: 500, text: 'On a card that isn’t set up yet' }],
  leftOutLines: [
    { reference: 'r1', date: '2026-11-23', cents: 99, description: 'APPLE.COM/BILL', status: 'missing', cardId: 'c1', cardLabel: 'CHRI91608', action: 'assign' },
    { reference: 'r2', date: '2026-11-24', cents: 500, description: 'SOMEWHERE', status: 'no_card', cardId: '', cardLabel: '', action: 'setup' }] };

  it('lists each left-out line under its reason, with an Assign cardholder button for a card nobody holds', async () => {
    api.loadTieOut.mockResolvedValue(FLAGGED);
    const onAssignCard = vi.fn(); const onSetUpCards = vi.fn();
    render(<TieOutStrip scope={{ issuer: 'amex', month: '2026-11' }} variant="full" expenses={[]} refresh={0} onShowLines={() => {}} onUpload={() => {}} onAssignCard={onAssignCard} onSetUpCards={onSetUpCards} />);
    fireEvent.click(await screen.findByRole('button', { name: /Why 2\?/ }));
    expect(screen.getByText(/APPLE\.COM\/BILL/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Assign cardholder' }));
    expect(onAssignCard).toHaveBeenCalledWith({ id: 'c1', label: 'CHRI91608' });
    fireEvent.click(screen.getByRole('button', { name: 'Set up card' }));
    expect(onSetUpCards).toHaveBeenCalled();
  });
});
