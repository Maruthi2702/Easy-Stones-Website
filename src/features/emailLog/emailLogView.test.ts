import { describe, expect, it } from 'vitest';
import { activeCount, dayLabel, dayRange, isFiltered, keptUntilLabel, litTile, localDay, recipientsSummary, startingFilters, tilesFor, timeLabel } from './emailLogView';

describe('days', () => {
  it('writes a local day as YYYY-MM-DD', () => {
    expect(localDay(new Date(2026, 11, 21, 23, 59))).toBe('2026-12-21');
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
  it('covers a local day from its start to the next day\'s start', () => {
    const r = dayRange('2026-12-21')!;
    expect(new Date(r.from).getTime()).toBe(new Date(2026, 11, 21).getTime());
    expect(new Date(r.to).getTime()).toBe(new Date(2026, 11, 22).getTime());
    expect(dayRange('2026-12-31')!.to).toBe(new Date(2027, 0, 1).toISOString());
  });
  it('has no range for a blank or odd day', () => {
    expect(dayRange('')).toBeNull();
    expect(dayRange('Dec 21')).toBeNull();
  });
  it('says Today, Yesterday, a short date, or All days', () => {
    expect(dayLabel('2026-12-21', '2026-12-21')).toBe('Today');
    expect(dayLabel('2026-12-20', '2026-12-21')).toBe('Yesterday');
    expect(dayLabel('2026-12-18', '2026-12-21')).toBe('Fri, Dec 18');
    expect(dayLabel('', '2026-12-21')).toBe('All days');
    expect(dayLabel('odd', '2026-12-21')).toBe('odd');
  });
  it('shows a time, with the date only across all days', () => {
    const iso = new Date(2026, 11, 21, 8, 42).toISOString();
    expect(timeLabel(iso, false)).toBe('8:42 AM');
    expect(timeLabel(iso, true)).toBe('Dec 21, 8:42 AM');
    expect(timeLabel('nonsense', false)).toBe('');
  });
});

describe('filters', () => {
  it('starts on today with nothing else set', () => {
    expect(startingFilters('2026-12-21')).toEqual({ day: '2026-12-21', kind: '', result: '', search: '' });
  });
  it('counts the panel\'s filters but not the search or today', () => {
    const f = startingFilters('2026-12-21');
    expect(activeCount(f, '2026-12-21')).toBe(0);
    expect(activeCount({ ...f, search: 'ann' }, '2026-12-21')).toBe(0);
    expect(activeCount({ ...f, day: '', kind: 'supplier', result: 'failed' }, '2026-12-21')).toBe(3);
  });
  it('knows when the list is narrowed', () => {
    const f = startingFilters('2026-12-21');
    expect(isFiltered(f)).toBe(false);
    expect(isFiltered({ ...f, search: ' ' })).toBe(false);
    expect(isFiltered({ ...f, search: 'a' })).toBe(true);
    expect(isFiltered({ ...f, result: 'failed' })).toBe(true);
  });
});

describe('tiles', () => {
  const summary = { total: 5, failed: 1, byKind: { receipt_reminder: 2, visit_reminder: 3 } };
  it('lists All, each feature that sent something in the app\'s order, then Failed', () => {
    expect(tilesFor(summary, { kind: '', result: '' }).map(t => [t.id, t.count])).toEqual([['all', 5], ['visit_reminder', 3], ['receipt_reminder', 2], ['failed', 1]]);
  });
  it('keeps the picked feature even with nothing in it, so it can be switched off', () => {
    expect(tilesFor({ total: 0, failed: 0, byKind: {} }, { kind: 'supplier', result: '' }).map(t => t.id)).toEqual(['all', 'supplier', 'failed']);
  });
  it('makes each tile a filter', () => {
    const t = tilesFor(summary, { kind: '', result: '' });
    expect(t.find(x => x.id === 'visit_reminder')!.filter).toEqual({ kind: 'visit_reminder', result: '' });
    expect(t.find(x => x.id === 'failed')).toMatchObject({ filter: { kind: '', result: 'failed' }, bad: true });
    expect(t[0]!.filter).toEqual({ kind: '', result: '' });
  });
  it('lights the right one', () => {
    expect(litTile({ kind: '', result: '' })).toBe('all');
    expect(litTile({ kind: 'supplier', result: '' })).toBe('supplier');
    expect(litTile({ kind: '', result: 'failed' })).toBe('failed');
    expect(litTile({ kind: '', result: 'sent_backup' })).toBe('');
  });
});

describe('keptUntilLabel', () => {
  it('names the day an opened message goes, and says nothing without a real date', () => {
    expect(keptUntilLabel(new Date(2027, 0, 21, 9).toISOString())).toBe('Kept until Jan 21, 2027.');
    expect(keptUntilLabel(null)).toBe('');
    expect(keptUntilLabel(undefined)).toBe('');
    expect(keptUntilLabel('not a date')).toBe('');
  });
});

describe('recipientsSummary', () => {
  const people = [{ address: 'a@x.com', role: 'to' as const }, { address: 'b@x.com', role: 'to' as const }, { address: 'c@x.com', role: 'cc' as const }];
  it('shows the first two, counts the rest, and keeps everyone for the tooltip with the cc marked', () => {
    expect(recipientsSummary(people)).toEqual({ shown: people.slice(0, 2), more: 1, all: 'a@x.com, b@x.com, c@x.com (cc)' });
  });
  it('shows everyone when there are few, and nothing for nobody', () => {
    expect(recipientsSummary(people.slice(0, 2))).toMatchObject({ more: 0, all: 'a@x.com, b@x.com' });
    expect(recipientsSummary([])).toEqual({ shown: [], more: 0, all: '' });
    expect(recipientsSummary(people, 3).more).toBe(0);
  });
});
