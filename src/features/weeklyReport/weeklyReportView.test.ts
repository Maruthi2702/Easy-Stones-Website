import { describe, expect, it } from 'vitest';
import {
  addPoint, basedOn, nextWeekCustomers, visitedCustomers, clearLocalCopy, dueLine, editPoint, emptySectionTitles, filterTeam, keepIdea, keptIdeas, localKey, originBadge, readLocalCopy, removePoint, restorePoint,
  saveLabel, sectionsEqual, sendCheck, sentLine, sourcesOf, standingTone, stepWeek, tilesFor, weekHeading, withoutBlanks, writeLocalCopy
} from './weeklyReportView';
import type { Store } from './weeklyReportView';
import { emptySections } from '../../utils/weeklyReport';
import type { Point } from '../../utils/weeklyReport';
import { WEEK, hex, sampleFacts } from '../../utils/weeklyReportFixtures';
import type { OpenAnswer, ReportView, TeamRow } from './weeklyReportApi';

const point = (id: string, text: string, extra: Partial<Point> = {}): Point => ({ id, text, refs: [], origin: 'ai', ...extra });
const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
};

describe('saving', () => {
  it('says what the page is doing, in plain words', () => {
    const now = 100_000;
    expect(saveLabel('dirty', null, now)).toBe('Saving…');
    expect(saveLabel('saving', null, now)).toBe('Saving…');
    expect(saveLabel('saved', now - 1000, now)).toBe('Saved');
    expect(saveLabel('saved', now - 20_000, now)).toBe('Saved 20s ago');
    expect(saveLabel('saved', now - 180_000, now)).toBe('Saved 3 min ago');
    expect(saveLabel('offline', null, now)).toMatch(/Offline/);
    expect(saveLabel('conflict', null, now)).toMatch(/somewhere else/);
    expect(saveLabel('error', null, now)).toMatch(/trying again/);
    expect(saveLabel('idle', null, now)).toBe('');
    expect(saveLabel('saved', null, now)).toBe('');
  });
  it('steps a week at a time', () => {
    expect(stepWeek('2026-12-13', -1)).toBe('2026-12-06');
    expect(stepWeek('2026-12-13', 1)).toBe('2026-12-20');
    expect(weekHeading(WEEK)).toBe('Dec 13 – 19, 2026');
  });
});

describe('the copy kept on this device', () => {
  const copy = { sections: { ...emptySections(), plan: [point('a', 'Keep me')] }, baseUpdatedAt: '2026-12-17T20:00:00.000Z', savedAt: '2026-12-17T20:01:00.000Z' };
  it('round-trips and is keyed by report', () => {
    const store = memory();
    writeLocalCopy(store, 'r1', copy);
    expect(store.data.has(localKey('r1'))).toBe(true);
    expect(readLocalCopy(store, 'r1')).toEqual(copy);
    expect(readLocalCopy(store, 'r2')).toBeNull();
    clearLocalCopy(store, 'r1');
    expect(readLocalCopy(store, 'r1')).toBeNull();
  });
  it('never throws on a missing, full or damaged store', () => {
    expect(readLocalCopy(null, 'r')).toBeNull();
    expect(() => writeLocalCopy(null, 'r', copy)).not.toThrow();
    expect(() => clearLocalCopy(null, 'r')).not.toThrow();
    const broken: Store = { getItem: () => { throw new Error('private'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('x'); } };
    expect(readLocalCopy(broken, 'r')).toBeNull();
    expect(() => writeLocalCopy(broken, 'r', copy)).not.toThrow();
    expect(() => clearLocalCopy(broken, 'r')).not.toThrow();
    const junk = memory();
    junk.setItem(localKey('r'), '{not json');
    expect(readLocalCopy(junk, 'r')).toBeNull();
    junk.setItem(localKey('r'), JSON.stringify({ sections: {} }));
    expect(readLocalCopy(junk, 'r')).toBeNull();
  });
});

describe('editing points', () => {
  const base = { ...emptySections(), plan: [point('a', 'One'), point('b', 'Two', { origin: 'rep' })] };
  it('makes a changed AI or log point the rep’s own, and leaves their own as they are', () => {
    const s = editPoint(base, 'plan', 'a', 'One, reworded');
    expect(s.plan[0]).toMatchObject({ text: 'One, reworded', edited: true, origin: 'ai' });
    expect(editPoint(base, 'plan', 'b', 'Two!').plan[1]).toEqual({ id: 'b', text: 'Two!', refs: [], origin: 'rep' });
    expect(base.plan[0]!.text).toBe('One'); // never changes what it was given
  });
  it('adds a blank point of their own at the end', () => {
    const s = addPoint(base, 'issues', '', () => 'new1');
    expect(s.issues).toEqual([{ id: 'new1', text: '', refs: [], origin: 'rep' }]);
    expect(addPoint(base, 'plan', 'Call Kent', () => 'n2', { customerId: hex(1) }).plan[2]).toMatchObject({ text: 'Call Kent', customerId: hex(1) });
    expect(addPoint(base, 'accomplished').accomplished[0]!.id).toMatch(/^p/);
  });
  it('removes a point and puts it back where it was', () => {
    const { sections, removed } = removePoint(base, 'plan', 'a');
    expect(sections.plan.map((p) => p.id)).toEqual(['b']);
    expect(removed).toMatchObject({ index: 0, point: { id: 'a' } });
    expect(restorePoint(sections, 'plan', removed!.point, removed!.index).plan.map((p) => p.id)).toEqual(['a', 'b']);
    expect(restorePoint(base, 'plan', removed!.point, 0).plan).toHaveLength(2); // already there
    expect(removePoint(base, 'plan', 'zzz')).toEqual({ sections: base, removed: null });
  });
  it('keeps an idea or not, and counts the kept ones', () => {
    const s = { ...emptySections(), ideas: [point('i1', 'Idea one', { kept: false }), point('i2', 'Idea two')] };
    expect(keptIdeas(s)).toBe(0);
    const kept = keepIdea(s, 'i1', true);
    expect(keptIdeas(kept)).toBe(1);
    expect(keptIdeas(keepIdea(kept, 'i1', false))).toBe(0);
    expect(keptIdeas({ ...s, ideas: [point('i3', '   ', { kept: true })] })).toBe(0);
  });
  it('compares and tidies sections', () => {
    expect(sectionsEqual(base, { ...base })).toBe(true);
    expect(sectionsEqual(base, editPoint(base, 'plan', 'a', 'x'))).toBe(false);
    expect(withoutBlanks({ ...base, issues: [point('x', '  '), point('y', 'Real')] }).issues.map((p) => p.id)).toEqual(['y']);
  });
  it('names the empty sections that a send would leave bare', () => {
    expect(emptySectionTitles(base)).toEqual(['What I accomplished', 'Sales activities, opportunities, customer updates', 'Operational issues and recommendations']);
  });
});

describe('where a point came from', () => {
  const f = sampleFacts();
  it('describes every kind of line a point can cite', () => {
    const lines = sourcesOf(f, [`v:${hex(11)}`, `r:${hex(21)}`, `f:${hex(31)}`, `p:${hex(41)}`, `l:${hex(51)}`, `s:${hex(61)}`, `d:${hex(11)}`, `c:${hex(3)}`]);
    expect(lines.map((l) => l.kind)).toEqual(['Visit', 'Placed', 'Follow-up closed', 'Lead taken', 'Lost sale', 'On your calendar', 'Follow-up due', 'Overdue for a visit']);
    expect(lines[0]).toMatchObject({ customer: 'Acme Stone', title: 'Showroom visit', day: 'Mon Dec 14' });
    expect(lines[0]!.detail).toMatch(/20 slabs of Calacatta.*Outcome: Quote to follow/);
    expect(lines[1]).toMatchObject({ title: 'Display tower × 1', customer: 'Bayside Builders' });
    expect(lines[4]!.detail).toBe('Reason: Price · Competitor: Stone Depot');
    expect(lines[5]!.day).toBe('Mon Dec 21 9:00 AM');
    expect(lines[7]).toMatchObject({ title: '9 days overdue', detail: 'Level - 2' });
  });
  it('leaves out a line that is no longer there, and has nothing without facts', () => {
    expect(sourcesOf(f, [`v:${hex(999)}`, 'x:1'])).toEqual([]);
    expect(sourcesOf(null, [`v:${hex(11)}`])).toEqual([]);
  });
  it('badges a point by where its words came from', () => {
    expect(originBadge(point('a', 'x'))).toEqual({ label: 'AI draft', tone: 'ai' });
    expect(originBadge(point('a', 'x', { origin: 'facts' }))).toEqual({ label: 'From your log', tone: 'log' });
    expect(originBadge(point('a', 'x', { edited: true }))).toEqual({ label: 'Edited by you', tone: 'you' });
    expect(originBadge(point('a', 'x', { origin: 'rep' }))).toBeNull();
  });
});

describe('sending', () => {
  const report = (over: Partial<ReportView> = {}) => ({ id: 'r', status: 'draft', recipients: { to: { name: 'Sree', email: 's@x.com' }, cc: null }, sentAt: '2026-12-17T20:00:00.000Z', readAt: null, ...over }) as ReportView;
  const answer = (over: Partial<OpenAnswer> = {}) => ({ problems: [], reportsTo: { id: 'b', name: 'Sree', email: 's@x.com' }, report: report(), ...over }) as OpenAnswer;
  it('is allowed when there is someone to send to and nothing is in the way', () => {
    expect(sendCheck(answer(), false, false)).toEqual({ canSend: true, reason: '' });
  });
  it('says why not, in words that tell the rep what to do', () => {
    expect(sendCheck(answer({ report: report({ status: 'sent' }) }), false, false).reason).toBe('Already sent.');
    expect(sendCheck(answer(), false, true).reason).toMatch(/still being written/);
    expect(sendCheck(answer({ problems: ['no_reports_to'], reportsTo: null }), false, false).reason).toMatch(/set “Reports to”/);
    expect(sendCheck(answer({ problems: ['no_manager_email'] }), false, false).reason).toBe('Sree has no email on file. Ask an admin to add one.');
    expect(sendCheck(answer({ problems: ['no_manager_email'], reportsTo: null }), false, false).reason).toMatch(/^Your manager has no email/);
    expect(sendCheck(answer(), true, false)).toEqual({ canSend: false, reason: '' });
  });
  it('words the sent line with who it went to and whether they read it', () => {
    expect(sentLine(report())).toMatch(/^Sent .* to Sree · Not read yet$/);
    expect(sentLine(report({ readAt: '2026-12-18T17:05:00.000Z' }))).toMatch(/· Read /);
    expect(sentLine(report({ recipients: { to: null, cc: null } }))).not.toMatch(/to /);
    expect(sentLine(report({ sentAt: null }))).toBe('');
  });
  it('says how long is left', () => {
    const due = '2026-12-20T07:59:59.999Z';
    expect(dueLine(due, '2026-12-20T07:30:00.000Z', 'draft')).toBe('Due in less than an hour');
    expect(dueLine(due, '2026-12-20T02:00:00.000Z', 'draft')).toBe('Due in 6 hours');
    expect(dueLine(due, '2026-12-19T20:00:00.000Z', 'draft')).toBe('Due in 12 hours');
    expect(dueLine(due, '2026-12-19T07:00:00.000Z', 'draft')).toBe('Due tomorrow night');
    expect(dueLine(due, '2026-12-16T07:00:00.000Z', 'draft')).toBe('Due in 4 days');
    expect(dueLine(due, '2026-12-20T09:00:00.000Z', 'draft')).toMatch(/Past due/);
    expect(dueLine(due, '2026-12-16T07:00:00.000Z', 'sent')).toBe('');
  });
});

describe('the team', () => {
  const row = (name: string, standing: TeamRow['standing'], branch = 'Seattle', reportsTo = 'Sree'): TeamRow => ({ userId: name, name, branch, reportsTo, reportId: null, standing, label: standing, sentAt: null, readAt: null, read: false, toMe: false, dueAt: '' });
  const rows = [row('Jane', 'sent'), row('Sam', 'late', 'Kent'), row('Ann', 'overdue'), row('Bob', 'draft'), row('Cy', 'open'), row('Di', 'leave')];
  it('counts a tile per standing, with draft and not-started together as "not due yet"', () => {
    const counts = { expected: 5, sent: 1, late: 1, overdue: 1, pending: 2, leave: 1, read: 0 };
    expect(tilesFor(counts, rows).map((t) => [t.id, t.count])).toEqual([['all', 6], ['sent', 1], ['late', 1], ['overdue', 1], ['pending', 2], ['leave', 1]]);
  });
  it('filters by tile and by search over name, branch and who they report to', () => {
    expect(filterTeam(rows, 'all', '').length).toBe(6);
    expect(filterTeam(rows, 'pending', '').map((r) => r.name)).toEqual(['Bob', 'Cy']);
    expect(filterTeam(rows, 'all', ' kent ').map((r) => r.name)).toEqual(['Sam']);
    expect(filterTeam(rows, 'overdue', 'sree').map((r) => r.name)).toEqual(['Ann']);
    expect(filterTeam(rows, 'sent', 'zzz')).toEqual([]);
  });
  it('colours a standing', () => {
    expect(['sent', 'late', 'overdue', 'draft', 'leave'].map((s) => standingTone(s as never))).toEqual(['ok', 'warn', 'bad', 'muted', 'muted']);
  });
});

describe('basedOn', () => {
  it('counts what a point rests on, two kinds at most, and says nothing for a point of the rep\'s own', () => {
    expect(basedOn([])).toBe('');
    expect(basedOn(['v:1', 'v:2'])).toBe('Based on 2 visits');
    expect(basedOn(['v:1'])).toBe('Based on 1 visit');
    expect(basedOn(['v:1', 'r:1', 'l:1'])).toBe('Based on 1 visit · 1 placement');
    expect(basedOn(['x:1'])).toBe('');
  });
});

describe('the customer lists', () => {
  const f = sampleFacts();
  it('lists who was visited, most visits first, marking who the report mentions', () => {
    const said = { ...emptySections(), activities: [point('a', 'Acme', { customerId: hex(1) })], accomplished: [point('b', 'Placed a tower', { refs: [`r:${hex(21)}`] })] };
    const list = visitedCustomers(f, said);
    expect(list.map((c) => c.name)).toEqual(['Acme Stone', 'Cedar Kitchens', 'Bayside Builders']);
    expect(list.map((c) => c.note)).toEqual(['2 visits', '2 visits', '1 visit']);
    expect(list.map((c) => c.mentioned)).toEqual([true, false, true]);
  });
  it('lists next week: booked first in date order, then overdue, each customer once', () => {
    const g = sampleFacts();
    g.next.calendar.push({ ref: `s:${hex(62)}`, id: hex(62), customerId: hex(1), day: '2026-12-20', time: '', type: 'Call', notes: '' });
    g.next.overdueCustomers.push({ ref: `c:${hex(2)}`, customerId: hex(2), dueOn: '2026-12-10', daysOverdue: 1, level: '' }, { ref: `c:${hex(1)}`, customerId: hex(1), dueOn: '2026-12-10', daysOverdue: 0, level: '' });
    const list = nextWeekCustomers(g, emptySections());
    expect(list.map((c) => [c.name, c.note, c.overdue])).toEqual([
      ['Acme Stone', 'Sun Dec 20', false], ['Bayside Builders', 'Mon Dec 21 9:00 AM', false], ['Cedar Kitchens', '9 days overdue', true]
    ]);
    expect(nextWeekCustomers(f, { ...emptySections(), plan: [point('p', 'x', { refs: [`s:${hex(61)}`] })] }).find((c) => c.name === 'Bayside Builders')!.mentioned).toBe(true);
  });
  it('names a customer it has no record of, and says Due for one due today', () => {
    const g = sampleFacts();
    g.visits.push({ ...g.visits[0]!, id: hex(99), ref: `v:${hex(99)}`, customerId: hex(77) });
    g.next.overdueCustomers = [{ ref: `c:${hex(77)}`, customerId: hex(77), dueOn: '2026-12-19', daysOverdue: 0, level: '' }];
    expect(visitedCustomers(g, emptySections()).some((c) => c.name === 'A customer')).toBe(true);
    expect(nextWeekCustomers(g, emptySections()).find((c) => c.customerId === hex(77))!.note).toBe('Due');
  });
});
