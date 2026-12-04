import { describe, expect, it } from 'vitest';
import { initialsOf, namesLine, remindStatus, remindSummary } from './cardReceiptsView';

const NOW = new Date('2026-12-04T18:00:00Z');

describe('remindStatus', () => {
  it('names what each receipt is waiting for', () => {
    expect(remindStatus({ status: 'missing' } as never)).toBe('Missing receipt');
    expect(remindStatus({ status: 'draft' } as never)).toBe('Draft');
    expect(remindStatus({ status: 'sent_back' } as never)).toBe('Sent back');
    expect(remindStatus({ status: 'waiting', chips: [{ label: 'Accounting', done: false }, { label: 'Manager', done: false }] } as never)).toBe('Waiting for Accounting and Manager');
    expect(remindStatus({ status: 'waiting', chips: [{ label: 'Accounting', done: true }] } as never)).toBe('Waiting for approval');
  });
  it('says a question is open before anything else', () => {
    expect(remindStatus({ status: 'waiting', ask: { answeredAt: null }, chips: [{ label: 'Accounting', done: false }] } as never)).toBe('Question open');
  });
});

describe('remindSummary', () => {
  it('counts, totals, ages and the $150 line', () => {
    const s = remindSummary([
      { status: 'waiting', cents: 15000, date: '2026-11-30' },
      { status: 'waiting', cents: 2500, date: '2026-12-02' },
      { status: 'missing', cents: 500, date: '2026-12-03' }
    ] as never, NOW);
    expect(s.count).toBe(3);
    expect(s.cents).toBe(18000);
    expect(s.big).toBe(1);
    expect(s.oldest).toBeGreaterThanOrEqual(4);
    expect(s.statuses.map((t) => t.text)).toEqual(['2 waiting for approval', '1 missing a receipt']);
  });
});

describe('namesLine and initialsOf', () => {
  it('shortens a long list of names', () => {
    expect(namesLine(['A', 'B'])).toBe('A, B');
    expect(namesLine(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C +2');
  });
  it('makes initials', () => {
    expect(initialsOf('Maria Lopez')).toBe('ML');
    expect(initialsOf('Karunakar')).toBe('K');
    expect(initialsOf('')).toBe('');
  });
});
