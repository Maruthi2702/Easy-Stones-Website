import { describe, it, expect } from 'vitest';
import {
  levelOf, isTrackable, rhythmFor, weeksLabel, readRules, readReminderDays, readSummaryDay, readOverride, mayChangeScheduleAt,
  spreadOffset, dueDay, weekOf, previousWeek, weekFact, summarize, workdaysOf, onLeave, reminderDayFor, reminderToday, diffDays
} from './visitCadence.ts';

// Week of Sun 2026-11-29 – Sat 2026-12-05; "today" is Monday the 30th (as in the artifact's example).
const WEEK = weekOf('2026-11-30');
const TODAY = '2026-11-30';
const SINCE = '2026-01-05';

describe('Level and rhythm', () => {
  it('reads the stored Level, counting none as Level 3', () => {
    expect(levelOf('Level - 1')).toBe(1);
    expect(levelOf('Level - 4')).toBe(4);
    expect(levelOf('')).toBe(3);
    expect(levelOf(undefined)).toBe(3);
    expect(levelOf('Level - 9')).toBe(3);
  });

  it('uses the branch rule for the Level, and nothing when there is none', () => {
    const rules = { 1: 4, 2: 3, 3: null } as const;
    expect(rhythmFor('Level - 1', rules, null, TODAY)).toEqual({ weeks: 4, source: 'level' });
    expect(rhythmFor('Level - 3', rules, null, TODAY)).toEqual({ weeks: null, source: 'none' });
    expect(rhythmFor('Level - 4', rules, null, TODAY)).toEqual({ weeks: null, source: 'none' });
    expect(rhythmFor('Level - 1', undefined, null, TODAY)).toEqual({ weeks: null, source: 'none' });
  });

  it("lets a customer's override win, until its end day", () => {
    const rules = { 1: 4 } as const;
    expect(rhythmFor('Level - 1', rules, { mode: 'every', weeks: 8, until: '' }, TODAY)).toEqual({ weeks: 8, source: 'override' });
    expect(rhythmFor('Level - 1', rules, { mode: 'none', weeks: null, until: '' }, TODAY)).toEqual({ weeks: null, source: 'override' });
    expect(rhythmFor('Level - 1', rules, { mode: 'every', weeks: 8, until: '2026-11-30' }, TODAY).source).toBe('override');
    expect(rhythmFor('Level - 1', rules, { mode: 'every', weeks: 8, until: '2026-11-29' }, TODAY)).toEqual({ weeks: 4, source: 'level' });
  });

  it('words a rhythm', () => {
    expect(weeksLabel(1)).toBe('Every week');
    expect(weeksLabel(4)).toBe('Every 4 weeks');
    expect(weeksLabel(null)).toBe('Not tracked');
  });

  it('leaves out inactive, closed-out and office customers', () => {
    expect(isTrackable({ isActive: true, status: 'Onboarded', customerType: 'Fabricator' })).toBe(true);
    expect(isTrackable({ isActive: false, status: 'Onboarded' })).toBe(false);
    expect(isTrackable({ isActive: true, status: 'Inactive' })).toBe(false);
    expect(isTrackable({ isActive: true, status: 'Not Interested' })).toBe(false);
    expect(isTrackable({ isActive: true, status: 'Onboarded', customerType: 'Internal Office' })).toBe(false);
  });
});

describe('reading what a person typed', () => {
  it('reads a branch’s four rhythms', () => {
    const ok = readRules({ 1: 4, 2: '3', 3: null, 4: 'off' });
    expect(ok).toEqual({ ok: true, rules: { 1: 4, 2: 3, 3: null, 4: null } });
    expect(readRules({ 1: 5, 2: 3, 3: 2, 4: 1 }).ok).toBe(false);
    expect(readRules(null).ok).toBe(false);
  });

  it('reads reminder days, sorted and without repeats', () => {
    expect(readReminderDays([4, 1, 4])).toEqual({ ok: true, days: [1, 4] });
    expect(readReminderDays([])).toEqual({ ok: true, days: [] });
    expect(readReminderDays([7]).ok).toBe(false);
    expect(readReminderDays('Mon').ok).toBe(false);
  });

  it('reads the summary day or off', () => {
    expect(readSummaryDay('off')).toEqual({ ok: true, day: null });
    expect(readSummaryDay(null)).toEqual({ ok: true, day: null });
    expect(readSummaryDay(1)).toEqual({ ok: true, day: 1 });
    expect(readSummaryDay(9).ok).toBe(false);
  });

  it('needs a reason, a real rhythm and an end day that is not past', () => {
    expect(readOverride({ mode: 'every', weeks: 8, reason: 'Visits quarterly by agreement' }, TODAY))
      .toEqual({ ok: true, override: { mode: 'every', weeks: 8, until: '' }, reason: 'Visits quarterly by agreement' });
    expect(readOverride({ mode: 'none', reason: 'Closing soon', until: '2026-12-31' }, TODAY))
      .toEqual({ ok: true, override: { mode: 'none', weeks: null, until: '2026-12-31' }, reason: 'Closing soon' });
    expect(readOverride({ mode: 'every', weeks: 8, reason: 'abc' }, TODAY).ok).toBe(false);
    expect(readOverride({ mode: 'every', weeks: 5, reason: 'Not a real rhythm' }, TODAY).ok).toBe(false);
    expect(readOverride({ mode: 'every', weeks: 8, reason: 'Ended yesterday', until: '2026-11-29' }, TODAY).ok).toBe(false);
    expect(readOverride({ mode: 'every', weeks: 8, reason: 'Bad day', until: '2026-13-40' }, TODAY).ok).toBe(false);
    expect(readOverride({ mode: 'level', reason: 'Follow the Level' }, TODAY).ok).toBe(false);
  });
});

describe('who may change a branch', () => {
  const holder = (assignedLocations: string[]) => ({ permissions: ['view_customers', 'set_visit_schedule'], assignedLocations });
  it('needs the switch and the branch among your locations', () => {
    expect(mayChangeScheduleAt(holder(['Seattle']), 'Seattle')).toBe(true);
    expect(mayChangeScheduleAt(holder(['Seattle']), 'Atlanta')).toBe(false);
    expect(mayChangeScheduleAt(holder(['*']), 'Atlanta')).toBe(true);
    expect(mayChangeScheduleAt({ permissions: ['view_customers'], assignedLocations: ['Seattle'] }, 'Seattle')).toBe(false);
    expect(mayChangeScheduleAt({ permissions: ['set_visit_schedule'], assignedLocations: ['Seattle'] }, 'Seattle')).toBe(false);
  });
});

describe('due days', () => {
  it('is the last visit plus the rhythm', () => {
    expect(dueDay({ last: '2026-11-01', weeks: 4, trackingSince: SINCE, id: 'a' })).toBe('2026-11-29');
  });

  it('spreads customers with no visit over the first rhythm, the same way every time', () => {
    const span = 28;
    const days = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id) => dueDay({ last: '', weeks: 4, trackingSince: SINCE, id }));
    for (const d of days) { expect(d >= SINCE).toBe(true); expect(diffDays(SINCE, d)).toBeLessThan(span); }
    expect(new Set(days).size).toBeGreaterThan(1);
    expect(dueDay({ last: '', weeks: 4, trackingSince: SINCE, id: 'c1' })).toBe(days[0]);
    expect(spreadOffset('c1', 28)).toBeGreaterThanOrEqual(0);
  });

  it('spreads a customer whose due day fell before tracking began, instead of calling it overdue', () => {
    const d = dueDay({ last: '2025-01-01', weeks: 4, trackingSince: SINCE, id: 'old' });
    expect(d >= SINCE).toBe(true);
    expect(diffDays(SINCE, d)).toBeLessThan(28);
  });
});

describe("a week's list", () => {
  const fact = (o: Partial<Parameters<typeof weekFact>[0]> & { weeks: number | null }) =>
    weekFact({ id: 'x', lastBefore: '', visitedIn: false, ...o }, WEEK, TODAY, SINCE);

  it('knows the week', () => {
    expect(WEEK).toEqual({ start: '2026-11-29', end: '2026-12-05' });
    expect(previousWeek(WEEK)).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('is not tracked when there is no rhythm', () => {
    expect(fact({ weeks: null }).status).toBe('off');
  });

  it('is not due while the due day is after Saturday', () => {
    expect(fact({ weeks: 4, lastBefore: '2026-11-20' }).status).toBe('notdue'); // due Dec 18
  });

  it('is due when the due day falls this week, and overdue once it has passed', () => {
    expect(fact({ weeks: 4, lastBefore: '2026-11-07' })).toMatchObject({ status: 'due', dueOn: '2026-12-05' }); // due on the Saturday itself
    const dueWed = fact({ weeks: 2, lastBefore: '2026-11-18' }); // due Dec 2, a Wednesday
    expect(dueWed).toMatchObject({ status: 'due', dueOn: '2026-12-02', daysOverdue: 0 });
    const late = fact({ weeks: 4, lastBefore: '2026-11-01' }); // due Nov 29, before today
    expect(late).toMatchObject({ status: 'overdue', dueOn: '2026-11-29', daysOverdue: 1 });
  });

  it('is done when a visit fell in the week, however overdue it was', () => {
    expect(fact({ weeks: 4, lastBefore: '2026-10-01', visitedIn: true }).status).toBe('done');
  });

  it('keeps a planned day only while the customer is still owed', () => {
    expect(fact({ weeks: 4, lastBefore: '2026-11-01', plannedOn: '2026-12-02' }).plannedOn).toBe('2026-12-02');
    expect(fact({ weeks: 4, lastBefore: '2026-11-01', visitedIn: true, plannedOn: '2026-12-02' }).plannedOn).toBe('');
  });

  it('counts the list: target, done, overdue and what is still unplanned', () => {
    const facts = [
      fact({ id: 'a', weeks: 4, lastBefore: '2026-11-01', plannedOn: '2026-12-02' }), // overdue, planned
      fact({ id: 'b', weeks: 4, lastBefore: '2026-11-01' }), // overdue
      fact({ id: 'c', weeks: 2, lastBefore: '2026-11-18' }), // due
      fact({ id: 'd', weeks: 4, lastBefore: '2026-10-01', visitedIn: true }), // done
      fact({ id: 'e', weeks: 4, lastBefore: '2026-11-20' }), // not due
      fact({ id: 'f', weeks: null }) // not tracked
    ].map((f, i) => ({ ...f, id: 'abcdef'[i]! }));
    expect(summarize(facts)).toEqual({ target: 4, done: 1, overdue: 2, planned: 1, left: 3, unplanned: 2 });
  });
});

describe('time off', () => {
  it('has five workdays, Monday to Friday', () => {
    expect(workdaysOf(WEEK)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  });

  it('is On leave only when every workday is logged off', () => {
    expect(onLeave(workdaysOf(WEEK), WEEK)).toBe(true);
    expect(onLeave(workdaysOf(WEEK).slice(1), WEEK)).toBe(false);
    expect(onLeave([], WEEK)).toBe(false);
  });

  it('moves a reminder that falls on a day off to the next working day', () => {
    const off = new Set(['2026-12-03']);
    expect(reminderDayFor('2026-12-01', off, WEEK)).toBe('2026-12-01');
    expect(reminderDayFor('2026-12-03', off, WEEK)).toBe('2026-12-04');
    expect(reminderDayFor('2026-12-04', new Set(['2026-12-04']), WEEK)).toBeNull();
    expect(reminderDayFor('2026-12-04', new Set(['2026-12-04', '2026-12-05']), WEEK)).toBeNull();
  });
});

describe("a branch's reminder days", () => {
  it('sends the week’s list on the first day and what is left on later ones', () => {
    expect(reminderToday([1, 4], '2026-11-30')).toBe('first'); // Monday
    expect(reminderToday([1, 4], '2026-12-03')).toBe('later'); // Thursday
    expect(reminderToday([1, 4], '2026-12-01')).toBeNull();
    expect(reminderToday([], '2026-11-30')).toBeNull();
  });

  it('can be any of the seven days', () => {
    expect(reminderToday([0], '2026-11-29')).toBe('first'); // Sunday
    expect(reminderToday([6], '2026-12-05')).toBe('first'); // Saturday
  });

  it('moves a day that is time off, and a moved first reminder is still the first', () => {
    expect(reminderToday([1, 4], '2026-12-01', new Set(['2026-11-30']))).toBe('first');
    expect(reminderToday([1, 4], '2026-11-30', new Set(['2026-11-30']))).toBeNull();
  });
});
