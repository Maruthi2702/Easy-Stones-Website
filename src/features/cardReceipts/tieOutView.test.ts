import { describe, it, expect } from 'vitest';
import { stripWords, noStatementWords } from './tieOutView';
import type { TieOut } from '../../utils/statementTieOut';
import type { Expense } from './types';

const tally = (count: number, cents: number) => ({ count, cents });
const base: TieOut = { lines: 971, statement: tally(947, 41288015), inList: tally(934, 41231140), leftOut: tally(13, 56875), reasons: [], leftOutLines: [], payments: tally(24, -42000000), ties: false };
const scope = { issuer: 'amex', month: '2026-11' } as const;

describe('the tie-out strip words', () => {
  it('says the statement, the list and what was left out', () => {
    const w = stripWords({ ...base, period: { from: '2026-10-30', to: '2026-11-27' } }, scope);
    expect(w.title).toBe('November 2026 statement');
    expect(w.sub).toBe('Oct 30 – Nov 27 · 971 lines');
    expect(w.pill).toBe('13 lines have no expense');
    expect(w.tone).toBe('warn');
    expect(w.stats.map((s) => s.big)).toEqual(['947', '934', '13', '24']);
    expect(w.stats[0]!.small).toBe('$412,880.15');
    expect(w.foot).toBe('934 + 13 left out = 947, plus 24 card payments = 971 lines in the statement’s file.');
  });
  it('ties out when nothing is left over', () => {
    const w = stripWords({ ...base, statement: tally(934, 41231140), leftOut: tally(0, 0), lines: 958, ties: true }, scope);
    expect(w.pill).toBe('Ties out');
    expect(w.tone).toBe('ok');
    expect(w.foot).toBe('934 + 24 card payments = 958 lines in the statement’s file.');
  });
  it('says one line in the singular', () => {
    expect(stripWords({ ...base, leftOut: tally(1, 100) }, scope).pill).toBe('1 line has no expense');
  });
  it('is the empty strip with no lines', () => {
    const w = stripWords({ ...base, lines: 0 }, { issuer: 'amex', month: '2026-12' });
    expect(w).toMatchObject({ empty: true, pill: 'No statement yet', sub: 'No file uploaded', title: 'December 2026 statement' });
  });
  it('the slim line (Waiting for me) says how many of the statement wait for the viewer', () => {
    expect(stripWords(base, scope, 12).foot).toMatch(/^12 of the 934 receipts on this statement wait for you · the statement has 947 lines/);
  });
});

describe('not on a statement yet', () => {
  const e = (over: Partial<Expense>) => ({ cents: 1000, date: '2026-11-20', status: 'waiting', ...over }) as Expense;
  it('counts what to chase from the list itself', () => {
    const w = noStatementWords([e({ cents: 2500, date: '2026-11-24' }), e({ status: 'draft', date: '2026-11-02' }), e({ status: 'sent_back' })], { issuer: 'amex', month: 'none' });
    expect(w.title).toBe('Not on a statement yet');
    expect(w.pill).toBe('3 to chase');
    expect(w.stats.map((s) => s.big)).toEqual(['3', 'Nov 2', '1', '2']);
    expect(w.stats[0]!.small).toBe('$45.00');
  });
  it('has nothing to chase when the list is empty', () => {
    expect(noStatementWords([], { issuer: 'encore', month: 'none' })).toMatchObject({ pill: 'Nothing to chase', tone: 'ok' });
  });
});
