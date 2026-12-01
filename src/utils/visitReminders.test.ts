import { describe, it, expect } from 'vitest';
import { repWords, summaryWords, itemsFor, worthSending, weekLabel, VISITS_PATH } from './visitReminders.ts';
import type { ReminderItem } from './visitReminders.ts';
import { weekOf } from './visitCadence.ts';

const item = (company: string, status: ReminderItem['status'], daysOverdue = 0, plannedOn = '', dueOn = '2026-12-02'): ReminderItem => ({ company, status, daysOverdue, dueOn, plannedOn });
const ITEMS = [
  item('Rainier Surfaces', 'due', 0, '', '2026-12-03'),
  item('Cascade Stoneworks', 'overdue', 3, '2026-12-02', '2026-11-27'),
  item('Pioneer Countertops', 'overdue', 1, '', '2026-11-29'),
  item('Emerald Fabrication', 'done')
];
const SUMMARY = { target: 4, done: 1, overdue: 2, planned: 1, left: 3, unplanned: 2 };

describe('what a reminder lists', () => {
  it('lists what is owed, overdue first and longest first', () => {
    expect(itemsFor('first', ITEMS).map((i) => i.company)).toEqual(['Cascade Stoneworks', 'Pioneer Countertops', 'Rainier Surfaces']);
  });

  it('leaves out what is already planned on a later reminder', () => {
    expect(itemsFor('later', ITEMS).map((i) => i.company)).toEqual(['Pioneer Countertops', 'Rainier Surfaces']);
    expect(itemsFor('manual', ITEMS)).toHaveLength(3);
  });

  it('is worth sending only when there is something to say', () => {
    expect(worthSending('first', SUMMARY)).toBe(true);
    expect(worthSending('first', { ...SUMMARY, left: 0, unplanned: 0 })).toBe(false);
    expect(worthSending('later', { ...SUMMARY, unplanned: 0 })).toBe(false);
    expect(worthSending('later', SUMMARY)).toBe(true);
    expect(worthSending('manual', { ...SUMMARY, left: 0 })).toBe(false);
  });
});

describe('a rep’s reminder', () => {
  it('says the week’s list on the first day, with the overdue count', () => {
    const w = repWords({ kind: 'first', summary: SUMMARY, items: ITEMS });
    expect(w.title).toBe('Easy Surfaces');
    expect(w.body).toBe('3 customers to visit this week. 2 are overdue. Tap to plan your week.');
    expect(w.rows.map((r) => r.title)).toEqual(['Cascade Stoneworks', 'Pioneer Countertops', 'Rainier Surfaces']);
    expect(w.rows[0]!.sub).toBe('Overdue 3 days · planned Dec 2');
    expect(w.rows[1]!.sub).toBe('Overdue 1 day · not on your calendar');
    expect(w.rows[2]!.sub).toBe('Due Dec 3 · not on your calendar');
  });

  it('says what is still unplanned on a later day', () => {
    const w = repWords({ kind: 'later', summary: SUMMARY, items: ITEMS });
    expect(w.body).toBe('3 customers still to visit. 2 are not on your calendar yet.');
    expect(w.rows.map((r) => r.title)).toEqual(['Pioneer Countertops', 'Rainier Surfaces']);
  });

  it('names the manager on a Remind', () => {
    const w = repWords({ kind: 'manual', summary: SUMMARY, items: ITEMS, byName: 'Jeremy' });
    expect(w.body).toBe('Jeremy asked you to check your visits: 3 customers still to visit, 2 overdue.');
  });

  it('says it once and singular for one customer', () => {
    const one = { target: 1, done: 0, overdue: 1, planned: 0, left: 1, unplanned: 1 };
    expect(repWords({ kind: 'first', summary: one, items: [item('A', 'overdue', 2)] }).body).toBe('1 customer to visit this week. 1 is overdue. Tap to plan your week.');
  });

  it('keeps a long list short', () => {
    const many = Array.from({ length: 20 }, (_, i) => item(`Customer ${i}`, 'due', 0, '', '2026-12-03'));
    const w = repWords({ kind: 'first', summary: { target: 20, done: 0, overdue: 0, planned: 0, left: 20, unplanned: 20 }, items: many });
    expect(w.rows).toHaveLength(15);
    expect(w.more).toBe(5);
  });

  it('opens the Dashboard', () => {
    expect(VISITS_PATH).toBe('/sales?tab=dashboard');
  });
});

describe('the manager’s weekly summary', () => {
  const week = weekOf('2026-11-25'); // Nov 22 – Nov 28
  it('totals the team and lists who missed whom, leaving out someone on leave', () => {
    const w = summaryWords({
      branch: 'Seattle', week, people: [
        { name: 'Maya Ortiz', done: 7, target: 9, onLeave: false, missed: ['Cascade Stoneworks', 'Pioneer Countertops'] },
        { name: 'Jon Tate', done: 6, target: 9, onLeave: false, missed: ['A', 'B', 'C', 'D', 'E', 'F'] },
        { name: 'Dee Away', done: 0, target: 4, onLeave: true, missed: ['X'] }
      ]
    });
    expect(w.subject).toBe('Weekly visits · Seattle: 13 of 18 done last week');
    expect(w.intro).toBe('Seattle, Nov 22 – Nov 28. 8 customers were not visited.');
    expect(w.rows[0]).toEqual({ title: 'Maya Ortiz', sub: '7 of 9 · missed Cascade Stoneworks, Pioneer Countertops' });
    expect(w.rows[1]!.sub).toBe('6 of 9 · missed A, B, C, D and 2 more');
    expect(w.rows[2]).toEqual({ title: 'Dee Away', sub: 'On leave' });
  });

  it('says so when everyone was visited', () => {
    const w = summaryWords({ branch: 'Kent', week, people: [{ name: 'Priya Nair', done: 4, target: 4, onLeave: false, missed: [] }] });
    expect(w.intro).toBe('Kent, Nov 22 – Nov 28. Everyone on the list was visited.');
  });

  it('words a week', () => {
    expect(weekLabel(week)).toBe('Nov 22 – Nov 28');
  });
});
