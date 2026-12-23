import { describe, expect, it } from 'vitest';
import {
  SECTIONS, WEEKLY_REPORT, canOpenWeeklyReport, canSeeAllReports, canSeeTeamReports, canWriteWeeklyReport, cleanReason, currentWeek, dayInZone,
  dueInstant, emptyFacts, emptySections, factsSignature, isFutureWeek, isLate, isOnLeave, isWeekStart, mayReadReport, mayWriteReport, nextWeekOf,
  previousWeekOf, readableBy, reasonProblem, sectionTitle, standingOf, teamCounts, weekInstants, weekOf, workdaysOf, zoneOffsetMs, zonedInstant
} from './weeklyReport.ts';

const WEEK = { start: '2026-12-13', end: '2026-12-19' };

describe('the three switches', () => {
  it('open the page one at a time, and none opens nothing', () => {
    expect(canOpenWeeklyReport({ permissions: [] })).toBe(false);
    expect(canOpenWeeklyReport(null)).toBe(false);
    for (const key of Object.values(WEEKLY_REPORT)) expect(canOpenWeeklyReport({ permissions: [key] })).toBe(true);
    expect(canWriteWeeklyReport({ permissions: [WEEKLY_REPORT.TEAM] })).toBe(false);
    expect(canSeeTeamReports({ permissions: [WEEKLY_REPORT.ALL] })).toBe(false);
    expect(canSeeAllReports({ permissions: [WEEKLY_REPORT.ALL] })).toBe(true);
  });
});

describe('who may read whose report', () => {
  const staff = [
    { id: 'a1', location: 'Seattle', assignedLocations: ['Seattle'] },
    { id: 'a2', location: 'Seattle', assignedLocations: ['Seattle'] },
    { id: 'b1', location: 'Dallas', assignedLocations: ['Dallas'], reportsToId: 'm1' },
    { id: 'b2', location: 'Dallas', assignedLocations: ['Dallas'] },
    { id: 'admin', location: 'Seattle', assignedLocations: ['*'] }
  ];
  const viewer = (permissions: string[], id = 'm1', assignedLocations = ['Seattle']) => ({ id, permissions, assignedLocations });

  it('a person with only Write reads only their own', () => {
    const v = viewer([WEEKLY_REPORT.WRITE], 'a1');
    expect(mayReadReport(v, 'a1', staff)).toBe(true);
    expect(mayReadReport(v, 'a2', staff)).toBe(false);
    expect(mayWriteReport(v, 'a1')).toBe(true);
    expect(mayWriteReport(v, 'a2')).toBe(false);
  });
  it("See my team's covers the branch and whoever reports to them, never another branch", () => {
    const v = viewer([WEEKLY_REPORT.TEAM]);
    expect(mayReadReport(v, 'a1', staff)).toBe(true);
    expect(mayReadReport(v, 'b1', staff)).toBe(true); // Dallas, but reports to m1
    expect(mayReadReport(v, 'b2', staff)).toBe(false);
    expect(mayReadReport(v, 'admin', staff)).toBe(false); // an all-locations login is on no branch's team
    expect(mayReadReport(v, 'm1', staff)).toBe(false); // read-only switch: not even their own without Write
    expect(mayWriteReport(v, 'm1')).toBe(false);
  });
  it('Write and Team together include the viewer', () => {
    expect(mayReadReport(viewer([WEEKLY_REPORT.TEAM, WEEKLY_REPORT.WRITE]), 'm1', staff)).toBe(true);
  });
  it("See everyone's reads everyone, and an all-locations login with Team does too", () => {
    expect(readableBy(viewer([WEEKLY_REPORT.ALL]), staff)).toBe('*');
    expect(readableBy(viewer([WEEKLY_REPORT.TEAM], 'x', ['*']), staff)).toBe('*');
  });
  it('no switch reads nothing', () => {
    expect(mayReadReport(viewer([]), 'a1', staff)).toBe(false);
    expect(mayReadReport(null, 'a1', staff)).toBe(false);
    expect(mayReadReport(viewer([WEEKLY_REPORT.TEAM]), '', staff)).toBe(false);
  });
});

describe('the week', () => {
  it('runs Sunday to Saturday', () => {
    expect(weekOf('2026-12-17')).toEqual(WEEK);
    expect(weekOf('2026-12-13')).toEqual(WEEK);
    expect(weekOf('2026-12-19')).toEqual(WEEK);
    expect(weekOf('nope')).toBeNull();
    expect(isWeekStart('2026-12-13')).toBe(true);
    expect(isWeekStart('2026-12-14')).toBe(false);
    expect(isWeekStart(7)).toBe(false);
    expect(nextWeekOf(WEEK)).toEqual({ start: '2026-12-20', end: '2026-12-26' });
    expect(previousWeekOf(WEEK)).toEqual({ start: '2026-12-06', end: '2026-12-12' });
  });
  it('takes the day from the branch clock, not the viewer', () => {
    const lateSaturdayInSeattle = new Date('2026-12-20T07:30:00Z'); // 11:30 PM Saturday Dec 19 in Seattle, already Sunday in New York
    expect(dayInZone(lateSaturdayInSeattle, 'America/Los_Angeles')).toBe('2026-12-19');
    expect(dayInZone(lateSaturdayInSeattle, 'America/New_York')).toBe('2026-12-20');
    expect(currentWeek(lateSaturdayInSeattle, 'America/Los_Angeles')).toEqual(WEEK);
    expect(currentWeek(lateSaturdayInSeattle, 'America/New_York')).toEqual({ start: '2026-12-20', end: '2026-12-26' });
  });
  it('is future when it has not started on that clock', () => {
    const now = new Date('2026-12-17T20:00:00Z');
    expect(isFutureWeek({ start: '2026-12-20', end: '2026-12-26' }, now, 'America/Los_Angeles')).toBe(true);
    expect(isFutureWeek(WEEK, now, 'America/Los_Angeles')).toBe(false);
  });
  it('lists Monday to Friday and recognises a whole week off', () => {
    expect(workdaysOf(WEEK)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(isOnLeave(workdaysOf(WEEK), WEEK)).toBe(true);
    expect(isOnLeave(['2026-12-14'], WEEK)).toBe(false);
    expect(isOnLeave([], WEEK)).toBe(false);
  });
});

describe('the Saturday 11:59 PM deadline on the branch clock', () => {
  it('Seattle: 11:58 PM Saturday is on time, midnight is late', () => {
    expect(isLate(new Date('2026-12-20T07:58:00Z'), WEEK, 'America/Los_Angeles')).toBe(false);
    expect(isLate(new Date('2026-12-20T07:59:59.999Z'), WEEK, 'America/Los_Angeles')).toBe(false);
    expect(isLate(new Date('2026-12-20T08:00:00.000Z'), WEEK, 'America/Los_Angeles')).toBe(true);
    expect(dueInstant(WEEK, 'America/Los_Angeles').toISOString()).toBe('2026-12-20T07:59:59.999Z');
  });
  it('other zones use their own Saturday night', () => {
    expect(dueInstant(WEEK, 'America/New_York').toISOString()).toBe('2026-12-20T04:59:59.999Z');
    expect(dueInstant(WEEK, 'America/Chicago').toISOString()).toBe('2026-12-20T05:59:59.999Z');
    expect(dueInstant(WEEK, 'America/Denver').toISOString()).toBe('2026-12-20T06:59:59.999Z');
    // 11:58 PM Eastern on Saturday is on time for New York, and late for Seattle's clock would have been 8:58 PM: on time too.
    expect(isLate(new Date('2026-12-20T04:58:00Z'), WEEK, 'America/New_York')).toBe(false);
    expect(isLate(new Date('2026-12-20T05:01:00Z'), WEEK, 'America/New_York')).toBe(true);
  });
  it('is right across the fall daylight-saving change (Sunday Nov 1, 2026)', () => {
    const before = { start: '2026-10-25', end: '2026-10-31' };
    const during = { start: '2026-11-01', end: '2026-11-07' };
    expect(dueInstant(before, 'America/Los_Angeles').toISOString()).toBe('2026-11-01T06:59:59.999Z'); // still PDT (UTC-7)
    expect(weekInstants(during, 'America/Los_Angeles').from.toISOString()).toBe('2026-11-01T07:00:00.000Z'); // midnight is still PDT
    expect(dueInstant(during, 'America/Los_Angeles').toISOString()).toBe('2026-11-08T07:59:59.999Z'); // now PST (UTC-8)
    expect(weekInstants(during, 'America/Los_Angeles').to.toISOString()).toBe('2026-11-08T08:00:00.000Z');
  });
  it('is right across the spring change (Sunday Mar 8, 2026)', () => {
    const w = { start: '2026-03-08', end: '2026-03-14' };
    expect(weekInstants(w, 'America/Los_Angeles').from.toISOString()).toBe('2026-03-08T08:00:00.000Z'); // PST
    expect(dueInstant(w, 'America/Los_Angeles').toISOString()).toBe('2026-03-15T06:59:59.999Z'); // PDT
    expect(zoneOffsetMs('America/Los_Angeles', new Date('2026-03-08T12:00:00Z'))).toBe(-7 * 3_600_000);
    expect(zoneOffsetMs('America/Los_Angeles', new Date('2026-03-08T09:59:59Z'))).toBe(-8 * 3_600_000);
  });
  it('finds an instant for a local time that does not exist (the skipped hour) without looping', () => {
    const t = zonedInstant('2026-03-08', '02:30:00', 'America/Los_Angeles');
    expect(Number.isNaN(t.getTime())).toBe(false);
  });
});

describe('where a week stands', () => {
  const due = new Date('2026-12-20T07:59:59.999Z');
  const before = new Date('2026-12-18T12:00:00Z'), after = new Date('2026-12-21T12:00:00Z');
  it('is Sent or Sent late once sent, whatever the week was', () => {
    expect(standingOf({ report: { status: 'sent', sentLate: false }, onLeave: false, now: after, due })).toBe('sent');
    expect(standingOf({ report: { status: 'sent', sentLate: true }, onLeave: true, now: after, due })).toBe('late');
  });
  it('is On leave for a week off, never Not sent', () => {
    expect(standingOf({ report: null, onLeave: true, now: after, due })).toBe('leave');
  });
  it('is Not sent after the deadline, In progress or Not started before it', () => {
    expect(standingOf({ report: { status: 'draft' }, onLeave: false, now: after, due })).toBe('overdue');
    expect(standingOf({ report: null, onLeave: false, now: after, due })).toBe('overdue');
    expect(standingOf({ report: { status: 'draft' }, onLeave: false, now: before, due })).toBe('draft');
    expect(standingOf({ report: null, onLeave: false, now: before, due })).toBe('open');
  });
  it('counts the team, leaving people on leave out of "expected"', () => {
    const c = teamCounts([
      { standing: 'sent', read: true }, { standing: 'late', read: false }, { standing: 'overdue', read: false },
      { standing: 'draft', read: false }, { standing: 'open', read: false }, { standing: 'leave', read: false }
    ]);
    expect(c).toEqual({ expected: 5, sent: 1, late: 1, overdue: 1, pending: 2, leave: 1, read: 1 });
  });
});

describe('small things', () => {
  it('names the five sections', () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(['accomplished', 'plan', 'activities', 'issues', 'ideas']);
    expect(sectionTitle('issues')).toBe('Operational issues and recommendations');
  });
  it('asks for a reason of a few words', () => {
    expect(cleanReason('  too   short \n ')).toBe('too short');
    expect(cleanReason('x'.repeat(500))).toHaveLength(200);
    expect(reasonProblem('abc')).toMatch(/why/i);
    expect(reasonProblem('forgot a customer')).toBeNull();
    expect(cleanReason(undefined)).toBe('');
  });
  it('notices that the log changed since the draft', () => {
    const a = emptyFacts(WEEK, { id: 'u', name: 'U' });
    const sig = factsSignature(a);
    const b = { ...a, visits: [{ ref: 'v:1', id: 'v1', customerId: 'c', day: '2026-12-14', type: 'x', label: 'X', contact: '', notes: 'n', outcome: '', followUp: '', followUpDate: '' }] };
    expect(factsSignature(b)).not.toBe(sig);
    expect(factsSignature(a)).toBe(sig);
    expect(emptySections().ideas).toEqual([]);
  });
});
