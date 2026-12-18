import { describe, it, expect } from 'vitest';
import {
  MAX_ROWS, buildDigests, clockFor, daysBetween, isLastWorkingDayOfMonth, quietReason, stampFor, stepDue, waitingSinceOf, workingDaysBetween,
  type DigestExpense
} from './receiptDigest.ts';
import type { Person } from './receiptReminders.ts';
import { withSwitches } from '../testing/receiptSwitches.ts';

const id = (n: number) => n.toString(16).padStart(24, '0');
const P = { maria: id(1), ray: id(2), dana: id(3), ann: id(5), ada: id(7), abe: id(8), ken: id(9), gone: id(10), bob: id(11) };
const STAFF: Person[] = ([
  { _id: P.maria, displayName: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', email: 'maria@x.test' },
  { _id: P.ray, displayName: 'Ray Ortiz', role: 'sales_rep', location: 'Atlanta', email: 'ray@x.test' },
  { _id: P.dana, displayName: 'Dana Whitfield', role: 'manager', location: 'Seattle', email: 'dana@x.test' },
  { _id: P.ann, displayName: 'Ann Count', role: 'accounting', location: 'Seattle', email: 'ann@x.test' },
  { _id: P.ada, displayName: 'Ada Min', role: 'admin', assignedLocations: ['*'], email: 'ada@x.test' },
  { _id: P.abe, displayName: 'Abe Root', role: 'admin', assignedLocations: ['*'], email: 'abe@x.test' },
  { _id: P.ken, displayName: 'Ken Boss', role: 'manager', location: 'Atlanta', email: 'ken@x.test' },
  { _id: P.gone, displayName: 'Gone Rep', role: 'sales_rep', location: 'Seattle', email: 'g@x.test', isActive: false },
  { _id: P.bob, displayName: 'Bob Ross', role: 'sales_rep', location: 'Seattle', email: 'bob@x.test' }
]).map(withSwitches);

// Tuesday 2026-12-01, 9:00 AM in Seattle (UTC-8) and noon in Atlanta.
const TUE = new Date('2026-12-01T17:00:00Z');
const at = (day: string, hourUtc = 17) => `${day}T${String(hourUtc).padStart(2, '0')}:00:00Z`;
const expense = (over: Partial<DigestExpense> = {}): DigestExpense => ({
  _id: id(100), userId: P.maria, holderName: 'Maria Lopez', merchant: 'Shell', cents: 6120, date: '2026-11-26', location: 'Seattle',
  status: 'missing', voidedAt: null, reminders: {}, createdAt: at('2026-11-29'), ...over
});
const decision = (by: string) => ({ by, byName: 'x', at: TUE, comment: '' });
const run = (expenses: DigestExpense[], over: Record<string, unknown> = {}) => buildDigests({ expenses, staff: STAFF, now: TUE, ...over });
const of = (r: ReturnType<typeof run>, personId: string) => r.digests.find((d) => d.personId === personId);

describe('days and the quiet rules', () => {
  it('counts calendar and working days', () => {
    expect(daysBetween('2026-11-26', '2026-12-01')).toBe(5);
    expect(workingDaysBetween('2026-11-26', '2026-12-01')).toBe(3); // Fri, Mon, Tue
    expect(workingDaysBetween('2026-11-28', '2026-11-29')).toBe(0); // a weekend
  });
  it('the last working day of a month', () => {
    expect(isLastWorkingDayOfMonth('2026-12-31')).toBe(true);
    expect(isLastWorkingDayOfMonth('2026-11-30')).toBe(true); // Monday, and the 29th is a Sunday
    expect(isLastWorkingDayOfMonth('2026-12-04')).toBe(false);
    expect(isLastWorkingDayOfMonth('2026-11-29')).toBe(false);
  });
  it('weekdays 8:00 to 12:59 on the branch clock, never on time off', () => {
    const sea = (iso: string) => clockFor('Seattle', new Date(iso));
    expect(quietReason({ clock: sea('2026-12-01T17:00:00Z') })).toBe('');
    expect(quietReason({ clock: sea('2026-12-01T15:59:00Z') })).toBe('outside hours'); // 7:59
    expect(quietReason({ clock: sea('2026-12-01T21:00:00Z') })).toBe('outside hours'); // 1:00 PM
    expect(quietReason({ clock: sea('2026-12-01T20:59:00Z') })).toBe(''); // 12:59 PM
    expect(quietReason({ clock: sea('2026-12-05T17:00:00Z') })).toBe('weekend');
    expect(quietReason({ clock: sea('2026-12-06T17:00:00Z') })).toBe('weekend');
    expect(quietReason({ clock: sea('2026-12-01T17:00:00Z'), onLeave: true })).toBe('time off');
    expect(quietReason({ clock: sea('2026-12-01T03:00:00Z'), enforceWindow: false })).toBe(''); // Monday evening in Seattle
  });
  it('Atlanta runs on Eastern time', () => {
    expect(clockFor('Atlanta', TUE)).toMatchObject({ today: '2026-12-01', hour: 12 });
  });
});

describe('the ladder of steps', () => {
  it('waits for the first step, then the next, and never twice in a day', () => {
    expect(stepDue([2, 3], { on: '', n: 0 }, 1, '2026-12-01', true)).toBeNull();
    expect(stepDue([2, 3], { on: '', n: 0 }, 2, '2026-12-01', true)).toBe(1);
    expect(stepDue([2, 3], { on: '2026-12-01', n: 1 }, 3, '2026-12-01', true)).toBeNull();
    expect(stepDue([2, 3], { on: '2026-11-30', n: 1 }, 3, '2026-12-01', true)).toBe(2);
    expect(stepDue([2, 3], { on: '2026-11-30', n: 1 }, 2, '2026-12-01', true)).toBeNull();
  });
  it('an old receipt gets only the last step', () => {
    expect(stepDue([2, 3], { on: '', n: 0 }, 10, '2026-12-01', true)).toBe(2);
  });
  it('after the last step: every 3rd working day for the cardholder, never for the others', () => {
    expect(stepDue([2, 3], { on: '2026-11-26', n: 2 }, 9, '2026-12-01', true)).toBe(3); // Fri, Mon, Tue
    expect(stepDue([2, 3], { on: '2026-11-27', n: 2 }, 9, '2026-12-01', true)).toBeNull(); // Mon, Tue
    expect(stepDue([2, 3], { on: '2026-11-26', n: 2 }, 9, '2026-12-01', false)).toBeNull();
  });
});

describe('what a receipt remembers', () => {
  it('a stamp from an earlier state does not count', () => {
    const e = expense({ reminders: { digestKind: 'missing', digestOn: '2026-11-26', digestN: 2 } });
    expect(stampFor(e, 'holder', 'sent_back', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '', n: 0 });
    expect(stampFor(e, 'holder', 'missing', '2026-11-20', 'America/Los_Angeles')).toEqual({ on: '2026-11-26', n: 2 });
    expect(stampFor(e, 'holder', 'missing', '2026-11-27', 'America/Los_Angeles')).toEqual({ on: '', n: 0 });
  });
  it('a receipt reminded before the digest existed counts as reminded', () => {
    const day2 = expense({ reminders: { missing2At: at('2026-11-30') } });
    expect(stampFor(day2, 'holder', 'missing', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '2026-11-30', n: 1 });
    expect(stampFor(day2, 'accounting', 'missing', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '', n: 0 });
    const day3 = expense({ reminders: { missing2At: at('2026-11-29'), missing3At: at('2026-11-30') } });
    expect(stampFor(day3, 'holder', 'missing', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '2026-11-30', n: 2 });
    expect(stampFor(day3, 'accounting', 'missing', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '2026-11-30', n: 1 });
    // …but not for a receipt that was later sent back.
    expect(stampFor(day3, 'holder', 'sent_back', '2026-11-28', 'America/Los_Angeles')).toEqual({ on: '', n: 0 });
  });
  it('dates when a receipt began waiting', () => {
    expect(waitingSinceOf({ createdAt: at('2026-11-20'), history: [] })?.toISOString().slice(0, 10)).toBe('2026-11-20');
    const history = [
      { at: at('2026-11-21'), action: 'added', changes: 'sent for approval' },
      { at: at('2026-11-25'), action: 'sent back', changes: 'Wrong category' },
      { at: at('2026-11-27'), action: 'edited', changes: 'category · sent for approval' }
    ];
    expect(waitingSinceOf({ createdAt: at('2026-11-20'), history })?.toISOString().slice(0, 10)).toBe('2026-11-27');
    expect(waitingSinceOf({ createdAt: at('2026-11-20'), history: [...history, { at: at('2026-11-30'), action: 'reopened', changes: '' }] })?.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(waitingSinceOf({ createdAt: null, history: [] })).toBeNull();
  });
});

describe('a charge with no receipt', () => {
  it('nothing on its first day, then the cardholder and the branch manager on day 2', () => {
    expect(run([expense({ createdAt: at('2026-11-30') })]).digests).toEqual([]);
    const r = run([expense({ createdAt: at('2026-11-29') })]);
    expect(r.digests.map((d) => d.personId).sort()).toEqual([P.maria, P.dana].sort());
    expect(of(r, P.maria)!.rows[0]).toMatchObject({ section: 'upload', ageDays: 2, merchant: 'Shell', cents: 6120, push: true, email: true });
    expect(of(r, P.dana)!.rows[0]).toMatchObject({ section: 'team', holderName: 'Maria Lopez' });
    expect(r.stamps.find((s) => s.audience === 'holder')).toMatchObject({ expenseId: id(100), personIds: [P.maria], patch: { digestKind: 'missing', digestOn: '2026-12-01', digestN: 1 } });
    expect(r.stamps.find((s) => s.audience === 'managers')!.patch).toMatchObject({ mgrOn: '2026-12-01', mgrN: 1 });
  });
  it('day 3 adds Accounting and every Admin', () => {
    const r = run([expense({ createdAt: at('2026-11-28') })]);
    expect(r.digests.map((d) => d.personId).sort()).toEqual([P.maria, P.dana, P.ann, P.ada, P.abe].sort());
    expect(r.stamps.find((s) => s.audience === 'accounting')!.patch).toMatchObject({ acctN: 1 });
    expect(r.stamps.find((s) => s.audience === 'holder')!.patch).toMatchObject({ digestN: 2 });
  });
  it('a stamped receipt is quiet, an old one with no stamps gets one message', () => {
    expect(run([expense({ createdAt: at('2026-11-20'), reminders: { digestKind: 'missing', digestOn: '2026-12-01', digestN: 2, mgrOn: '2026-12-01', mgrN: 2, acctOn: '2026-12-01', acctN: 1 } })]).digests).toEqual([]);
    const old = run([expense({ createdAt: at('2026-11-10') })]);
    expect(of(old, P.maria)!.rows).toHaveLength(1);
    expect(old.stamps.find((s) => s.audience === 'holder')!.patch).toMatchObject({ digestN: 2 });
  });
  it('after day 3 the cardholder alone, every 3rd working day', () => {
    const stamped = { digestKind: 'missing' as const, digestOn: '2026-11-26', digestN: 2, mgrOn: '2026-11-26', mgrN: 2, acctOn: '2026-11-26', acctN: 1 };
    const r = run([expense({ createdAt: at('2026-11-20'), reminders: stamped })]);
    expect(r.digests.map((d) => d.personId)).toEqual([P.maria]);
    expect(r.stamps[0]!.patch).toMatchObject({ digestN: 3, digestOn: '2026-12-01' });
    expect(run([expense({ createdAt: at('2026-11-20'), reminders: { ...stamped, digestOn: '2026-11-30' } })]).digests).toEqual([]);
  });
  it('a weekend never costs a reminder: it goes out on Monday, once', () => {
    const monday = new Date('2026-11-30T17:00:00Z');
    const r = buildDigests({ expenses: [expense({ createdAt: at('2026-11-26') })], staff: STAFF, now: monday });
    expect(of(r, P.maria)!.rows[0]!.ageDays).toBe(4);
    expect(r.stamps.find((s) => s.audience === 'holder')!.patch).toMatchObject({ digestN: 2 });
    const sat = buildDigests({ expenses: [expense({ createdAt: at('2026-11-26') })], staff: STAFF, now: new Date('2026-11-28T17:00:00Z') });
    expect(sat.digests).toEqual([]);
    expect(sat.held.map((h) => h.reason)).toContain('weekend');
    expect(sat.stamps).toEqual([]);
  });
  it('holds the digest outside the window or on time off and writes no stamp for it', () => {
    const early = buildDigests({ expenses: [expense()], staff: STAFF, now: new Date('2026-12-01T13:00:00Z') });
    expect(early.digests).toEqual([]);
    expect(early.held.every((h) => h.reason === 'outside hours')).toBe(true);
    expect(early.stamps).toEqual([]);
    const off = run([expense()], { onLeave: new Set([P.maria]) });
    expect(of(off, P.maria)).toBeUndefined();
    expect(off.held).toContainEqual({ personId: P.maria, name: 'Maria Lopez', reason: 'time off' });
    expect(of(off, P.dana)).toBeDefined();
    expect(off.stamps.find((s) => s.audience === 'holder')).toBeUndefined();
    expect(of(run([expense()], { enforceWindow: false }), P.maria)).toBeDefined();
    expect(buildDigests({ expenses: [expense()], staff: STAFF, now: new Date('2026-12-01T13:00:00Z'), enforceWindow: false }).digests.length).toBeGreaterThan(0);
  });
  it('an Admin\'s own charge, a voided one, one with no cardholder and a deactivated cardholder', () => {
    expect(run([expense({ userId: P.ada, holderName: 'Ada Min' })]).digests).toEqual([]);
    expect(run([expense({ voidedAt: TUE })]).digests).toEqual([]);
    expect(run([expense({ userId: '' })]).digests).toEqual([]);
    const gone = run([expense({ userId: P.gone, holderName: 'Gone Rep' })]);
    expect(of(gone, P.gone)).toBeUndefined();
    expect(of(gone, P.dana)).toBeDefined();
  });
  it('an Atlanta receipt reaches Atlanta\'s manager on Atlanta\'s clock', () => {
    const r = run([expense({ userId: P.ray, holderName: 'Ray Ortiz', location: 'Atlanta' })]);
    expect(r.digests.map((d) => d.personId).sort()).toEqual([P.ray, P.ken].sort());
    expect(of(r, P.ken)!.day).toBe('2026-12-01');
  });
});

describe('a receipt sent back', () => {
  const back = (days: number, over: Partial<DigestExpense> = {}) => expense({
    status: 'sent_back', createdAt: at('2026-11-10'), sentBack: { at: new Date(Date.parse(at('2026-12-01')) - days * 86_400_000).toISOString(), comment: 'Wrong category' }, ...over
  });
  it('day 1 is a push only, day 3 a push and an email, with the reason in the email', () => {
    expect(run([back(0)]).digests).toEqual([]);
    const one = of(run([back(1)]), P.maria)!;
    expect(one.rows[0]).toMatchObject({ section: 'sent_back', push: true, email: false, note: 'Wrong category' });
    expect(one.email).toBe(false);
    const three = of(run([back(3, { reminders: { digestKind: 'sent_back', digestOn: '2026-11-30', digestN: 1 } })]), P.maria)!;
    expect(three.rows[0]).toMatchObject({ push: true, email: true });
  });
  it('the manager is copied once, from day 5', () => {
    expect(of(run([back(4)]), P.dana)).toBeUndefined();
    expect(of(run([back(5)]), P.dana)!.rows[0]).toMatchObject({ section: 'team' });
    expect(run([back(5, { reminders: { digestKind: 'sent_back', mgrOn: '2026-11-30', mgrN: 1 } })]).digests.map((d) => d.personId)).not.toContain(P.dana);
  });
  it('what it was before does not count: a Missing receipt that was reminded, then sent back, starts again', () => {
    const r = run([back(1, { reminders: { missing2At: at('2026-11-20'), missing3At: at('2026-11-21') } })]);
    expect(of(r, P.maria)).toBeDefined();
  });
});

describe('a receipt waiting for approval', () => {
  const wait = (days: number, over: Partial<DigestExpense> = {}) => expense({
    status: 'waiting', cents: 6120, createdAt: new Date(Date.parse(at('2026-12-01')) - days * 86_400_000).toISOString(), ...over
  });
  it('Accounting hears from 2 days, every working morning', () => {
    expect(run([wait(1)]).digests).toEqual([]);
    const r = run([wait(2)]);
    expect(r.digests.map((d) => d.personId)).toEqual([P.ann]);
    expect(of(r, P.ann)!.rows[0]).toMatchObject({ section: 'approve', ageDays: 2, both: false });
    expect(r.stamps).toEqual([]);
  });
  it('$150 and up: the branch manager too, and the row says both approvals are needed', () => {
    const r = run([wait(3, { cents: 18200 })]);
    expect(of(r, P.ann)!.rows[0]!.both).toBe(true);
    expect(of(r, P.dana)!.rows[0]).toMatchObject({ section: 'approve', both: true });
    expect(of(r, P.ada)).toBeUndefined(); // the Admins come at 4 days
  });
  it('a manager\'s own $150 receipt can only be approved by an Admin, so the Admins hear from day 2', () => {
    const r = run([wait(2, { userId: P.dana, holderName: 'Dana Whitfield', cents: 18200 })]);
    expect(of(r, P.ann)).toBeDefined();
    expect(of(r, P.ada)!.rows[0]).toMatchObject({ section: 'approve', both: true });
    expect(of(r, P.abe)).toBeDefined();
  });
  it('the Admins are added at 4 days, minus whoever already approved and the cardholder', () => {
    const r3 = run([wait(3)]);
    expect(of(r3, P.ada)).toBeUndefined();
    const r4 = run([wait(4)]);
    expect(of(r4, P.ada)).toBeDefined();
    expect(of(r4, P.abe)).toBeDefined();
    const gave = run([wait(4, { approval: decision(P.abe) })]);
    expect(of(gave, P.abe)).toBeUndefined();
    expect(of(gave, P.ada)).toBeDefined();
    expect(of(run([wait(4, { userId: P.ada, holderName: 'Ada Min' })]), P.ada)).toBeUndefined();
  });
  it('counts from when it was last sent for approval, not from when it was made', () => {
    const r = run([wait(30, { history: [{ at: new Date(Date.parse(at('2026-12-01')) - 86_400_000).toISOString(), action: 'edited', changes: 'sent for approval' }] })]);
    expect(r.digests).toEqual([]);
  });
  it('an open question goes to the person asked: a push from 1 day, an email from 3', () => {
    const ask = (days: number) => wait(10, { ask: { to: P.dana, toName: 'Dana', by: P.ann, byName: 'Ann', at: new Date(Date.parse(at('2026-12-01')) - days * 86_400_000).toISOString(), question: 'Which job?', answer: '', answeredAt: null } });
    expect(run([ask(0)]).digests).toEqual([]);
    const one = run([ask(1)]);
    expect(one.digests.map((d) => d.personId)).toEqual([P.dana]);
    expect(of(one, P.dana)!.rows[0]).toMatchObject({ section: 'question', push: true, email: false });
    expect(of(run([ask(3)]), P.dana)!.rows[0]).toMatchObject({ push: true, email: true });
  });
});

describe('the digest itself', () => {
  it('merges what a person owes and approves into one, with counts', () => {
    const r = run([
      expense({ _id: id(1), createdAt: at('2026-11-28') }),
      expense({ _id: id(2), userId: P.dana, holderName: 'Dana Whitfield', status: 'waiting', createdAt: at('2026-11-27'), cents: 4000 })
    ]);
    const ann = of(r, P.ann)!;
    expect(ann.counts).toMatchObject({ approve: 1, team: 1 });
    const dana = of(r, P.dana)!;
    expect(dana.counts).toMatchObject({ team: 1, upload: 0 });
    expect(r.digests.filter((d) => d.personId === P.maria)).toHaveLength(1);
  });
  it('lists at most 10 receipts and counts the rest, oldest first', () => {
    const many = Array.from({ length: 13 }, (_, i) => expense({ _id: id(200 + i), merchant: `Shop ${i}`, createdAt: at(i === 12 ? '2026-11-01' : '2026-11-29') }));
    const d = of(run(many), P.maria)!;
    expect(d.rows).toHaveLength(MAX_ROWS);
    expect(d.more).toBe(3);
    expect(d.count).toBe(13);
    expect(d.rows[0]!.merchant).toBe('Shop 12');
    expect(d.cents).toBe(13 * 6120);
  });
  it('each receipt appears once per person', () => {
    const r = run([expense({ createdAt: at('2026-11-28') })]);
    for (const d of r.digests) expect(new Set(d.rows.map((x) => x.id)).size).toBe(d.rows.length);
  });
});

describe('Monday summary and month end', () => {
  const monday = new Date('2026-11-30T17:00:00Z');
  const open = [
    expense({ _id: id(1), createdAt: at('2026-11-20'), reminders: { digestKind: 'missing', digestOn: '2026-11-30', digestN: 2, mgrOn: '2026-11-30', mgrN: 2, acctOn: '2026-11-30', acctN: 1 } }),
    expense({ _id: id(2), userId: P.ray, holderName: 'Ray Ortiz', location: 'Atlanta', merchant: 'Lowes', cents: 11840, createdAt: at('2026-11-24'), reminders: { digestKind: 'missing', digestOn: '2026-11-30', digestN: 2, mgrOn: '2026-11-30', mgrN: 2, acctOn: '2026-11-30', acctN: 1 } }),
    expense({ _id: id(3), userId: P.bob, holderName: 'Bob Ross', status: 'waiting', createdAt: at('2026-11-25'), cents: 4000 })
  ];
  it('a manager sees their own branch, Accounting every branch, on Monday only', () => {
    const r = buildDigests({ expenses: open, staff: STAFF, now: monday });
    expect(of(r, P.dana)!.summary).toEqual([{ branch: 'Seattle', missing: 1, waiting: 1, oldest: 10, cents: 6120 + 4000 }]);
    expect(of(r, P.ken)!.summary.map((s) => s.branch)).toEqual(['Atlanta']);
    expect(of(r, P.ann)!.summary.map((s) => s.branch).sort()).toEqual(['Atlanta', 'Seattle']);
    expect(of(r, P.ann)!.push).toBe(true);
    expect(of(run(open), P.dana)).toBeUndefined();
  });
  it('a branch with nothing past its day is left out', () => {
    const r = buildDigests({ expenses: [expense({ createdAt: at('2026-11-29') })], staff: STAFF, now: monday });
    expect(of(r, P.ann)?.summary ?? []).toEqual([]);
  });
  it('Accounting and Admins get the counts on the last working day, as an email only', () => {
    const last = new Date('2026-12-31T17:00:00Z');
    const r = buildDigests({ expenses: [expense({ createdAt: at('2026-12-30') }), expense({ _id: id(5), status: 'waiting', createdAt: at('2026-12-30') })], staff: STAFF, now: last });
    expect(of(r, P.ann)!.monthEnd).toEqual({ waiting: 1, missing: 1 });
    expect(of(r, P.ann)).toMatchObject({ push: false, email: true });
    expect(of(r, P.dana)?.monthEnd ?? null).toBeNull();
  });
});
