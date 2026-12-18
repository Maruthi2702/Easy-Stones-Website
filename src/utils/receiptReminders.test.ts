import { describe, it, expect } from 'vitest';
import {
  previewMeta, reachedLabel,
  DAY2_MS, DAY3_MS, HOUR_MS, RECEIPT_REMINDER_MIGRATION, approverIds, cleanRemindBody, defaultGroupsFor, dueMissingReminders,
  groupByRecipient, groupForEmail, andList, audienceOf, actorsOf, missingRecipients, nobodyReason, previewGroups, missingStageOf, pacificDay, remindProblem, reminderGroupEmailWords, reminderHistory,
  reminderPushWords, resolveGroups, staffIndex, oldestFirst, ageOfDate, type Person, type ReminderExpense
} from './receiptReminders.ts';
import { withSwitches } from '../testing/receiptSwitches.ts';

const id = (n: number) => n.toString(16).padStart(24, '0');
const P = {
  rep: id(1), rep2: id(2), mgr: id(3), dir: id(4), acct: id(5), acct2: id(6), admin: id(7), admin2: id(8), kentMgr: id(9), gone: id(10), allMgr: id(11), mgrNoBranch: id(12)
};
const STAFF: Person[] = ([
  { _id: P.rep, displayName: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', email: 'maria@x.test' },
  { _id: P.rep2, displayName: 'Ray Ortiz', role: 'sales_rep', location: 'Kent', email: 'ray@x.test' },
  { _id: P.mgr, displayName: 'Dana Whitfield', role: 'manager', location: 'Seattle', email: 'dana@x.test' },
  { _id: P.dir, displayName: 'Dee Rector', role: 'director', location: 'Tacoma', assignedLocations: ['Seattle'], email: 'dee@x.test' },
  { _id: P.acct, displayName: 'Ann Count', role: 'accounting', email: 'ann@x.test' },
  { _id: P.acct2, displayName: 'Al Ledger', role: 'Accounting', email: '' },
  { _id: P.admin, displayName: 'Ada Min', role: 'admin', assignedLocations: ['*'], email: 'ada@x.test' },
  { _id: P.admin2, displayName: 'Abe Root', role: 'admin', email: 'abe@x.test' },
  { _id: P.kentMgr, displayName: 'Ken Boss', role: 'manager', location: 'Kent', email: 'ken@x.test' },
  { _id: P.gone, displayName: 'Old Manager', role: 'manager', location: 'Seattle', email: 'old@x.test', isActive: false },
  { _id: P.allMgr, displayName: 'Star Manager', role: 'manager', assignedLocations: ['*'], email: 'star@x.test' },
  { _id: P.mgrNoBranch, displayName: 'Lone Manager', role: 'manager', location: 'Spokane', email: 'lone@x.test' }
]).map(withSwitches);
const staff = staffIndex(STAFF);
const NOW = new Date('2026-11-23T20:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const missing = (over: Partial<ReminderExpense> = {}): ReminderExpense => ({
  _id: id(100), userId: P.rep, holderName: 'Maria Lopez', merchant: 'Shell', cents: 6120, date: '2026-11-20', location: 'Seattle',
  status: 'missing', voidedAt: null, reminders: {}, createdAt: ago(DAY2_MS), ...over
});
const decision = (by: string) => ({ by, byName: 'x', at: NOW, comment: '' });
const waiting = (over: Partial<ReminderExpense> = {}) => missing({ status: 'waiting', ...over });

describe('which Missing rows are due', () => {
  it('nothing before 48 h, day 2 at 48 h, day 3 at 72 h', () => {
    expect(missingStageOf(missing({ createdAt: ago(47 * HOUR_MS) }), NOW)).toBeNull();
    expect(missingStageOf(missing({ createdAt: ago(DAY2_MS) }), NOW)).toEqual({ stage: 'day2', stamps: { missing2At: NOW.toISOString() } });
    expect(missingStageOf(missing({ createdAt: ago(60 * HOUR_MS), reminders: { missing2At: ago(12 * HOUR_MS) } }), NOW)).toBeNull();
    expect(missingStageOf(missing({ createdAt: ago(DAY3_MS), reminders: { missing2At: ago(DAY3_MS - DAY2_MS) } }), NOW))
      .toEqual({ stage: 'day3', stamps: { missing3At: NOW.toISOString() } });
  });
  it('an old row first seen past 72 h gets only day 3, both stamps set', () => {
    expect(missingStageOf(missing({ createdAt: ago(10 * 24 * HOUR_MS) }), NOW))
      .toEqual({ stage: 'day3', stamps: { missing2At: NOW.toISOString(), missing3At: NOW.toISOString() } });
  });
  it('never twice, never a voided row, another status or a row with no cardholder', () => {
    const both = { missing2At: ago(1), missing3At: ago(1) };
    expect(missingStageOf(missing({ createdAt: ago(DAY3_MS), reminders: both }), NOW)).toBeNull();
    expect(missingStageOf(missing({ voidedAt: NOW }), NOW)).toBeNull();
    expect(missingStageOf(missing({ status: 'draft' }), NOW)).toBeNull();
    expect(missingStageOf(missing({ userId: '' }), NOW)).toBeNull();
    expect(missingStageOf(missing({ userId: null }), NOW)).toBeNull();
    expect(dueMissingReminders([missing(), missing({ createdAt: ago(1) }), missing({ userId: null })], NOW)).toHaveLength(1);
  });
});

describe('who each stage reaches', () => {
  it('day 2: emails the holder and the branch managers (directors by assignment, never the deactivated or "*" ones); pushes the holder', () => {
    const [due] = dueMissingReminders([missing()], NOW);
    expect(missingRecipients(due!, staff)).toEqual({ email: [P.rep, P.mgr, P.dir], push: [P.rep] });
  });
  it('day 2 at a branch with no manager: the Admins instead', () => {
    const [due] = dueMissingReminders([missing({ location: 'Bellingham' })], NOW);
    expect(missingRecipients(due!, staff)).toEqual({ email: [P.rep, P.admin, P.admin2], push: [P.rep] });
  });
  it('day 3: holder, managers, every Accounting member and every Admin, by email and push', () => {
    const [due] = dueMissingReminders([missing({ createdAt: ago(DAY3_MS) })], NOW);
    const want = [P.rep, P.mgr, P.dir, P.acct, P.acct2, P.admin, P.admin2];
    expect(missingRecipients(due!, staff)).toEqual({ email: want, push: want });
  });
  it('a deactivated cardholder is dropped, the others still hear', () => {
    const s = staffIndex(STAFF.map((p) => (p._id === P.rep ? { ...p, isActive: false } : p)));
    const [due] = dueMissingReminders([missing()], NOW);
    expect(missingRecipients(due!, s)).toEqual({ email: [P.mgr, P.dir], push: [] });
  });
  it('an Admin’s own charge is never chased (it waits for Accounting)', () => {
    const [due] = dueMissingReminders([missing({ userId: P.admin })], NOW);
    expect(missingRecipients(due!, staff)).toEqual({ email: [], push: [] });
  });
});

describe('the shared admin login', () => {
  it('is never offered or reminded, in any group', () => {
    const shared = id(99);
    const withShared = staffIndex([...STAFF, { _id: shared, username: 'admin', displayName: 'Admin', role: 'admin', email: 'admin@x.test' }]);
    expect(resolveGroups(['admins', 'approvers'], waiting({ cents: 1000 }), withShared)).not.toContain(shared);
    expect(approverIds(waiting({ cents: 1000 }), withShared)).not.toContain(shared);
    expect(previewGroups([waiting({ cents: 1000 })], withShared, P.mgr).admins.ids).not.toContain(shared);
  });
});

describe('groups by hand', () => {
  it('never the sender, never twice, active only', () => {
    expect(resolveGroups({ holder: true, managers: true, accounting: true }, missing(), staff, { senderId: P.mgr }))
      .toEqual([P.rep, P.dir, P.acct, P.acct2]);
    expect(resolveGroups(['admins', 'approvers'], waiting(), staff, { senderId: P.admin })).not.toContain(P.admin);
    expect(resolveGroups({ managers: true }, missing({ location: 'Bellingham' }), staff)).toEqual([]);
  });
  it('approvers: Accounting (and Admins) while the Accounting approval is open', () => {
    expect(approverIds(waiting({ cents: 1000 }), staff)).toEqual([P.acct, P.acct2, P.admin, P.admin2]);
  });
  it('approvers: the second approvers for a staff member’s $150+ receipt once Accounting approved', () => {
    expect(approverIds(waiting({ cents: 15_000, approval: decision(P.acct) }), staff)).toEqual([P.mgr, P.dir, P.admin, P.admin2]);
  });
  it('approvers: both slots open lists both, an Admin who gave the second is not asked for the first', () => {
    expect(new Set(approverIds(waiting({ cents: 20_000 }), staff))).toEqual(new Set([P.acct, P.acct2, P.admin, P.admin2, P.mgr, P.dir]));
    expect(approverIds(waiting({ cents: 20_000, secondApproval: decision(P.admin) }), staff)).toEqual([P.acct, P.acct2, P.admin2]);
  });
  it('approvers: Admins only for a manager’s, director’s or accounting member’s $150+ receipt', () => {
    expect(approverIds(waiting({ userId: P.mgr, cents: 15_000, approval: decision(P.acct) }), staff)).toEqual([P.admin, P.admin2]);
    expect(approverIds(waiting({ userId: P.acct, cents: 15_000, approval: decision(P.acct2) }), staff)).toEqual([P.admin, P.admin2]);
  });
  it('approvers: an Admin’s receipt needs only Accounting (another Admin may stand in), never the holder', () => {
    expect(approverIds(waiting({ userId: P.admin, cents: 50_000 }), staff)).toEqual([P.acct, P.acct2, P.admin2]);
  });
  it('approvers: an open question → only the person asked', () => {
    const ask = { to: P.dir, toName: 'Dee', by: P.acct, byName: 'Ann', at: NOW, question: 'Who was this?', answer: '', answeredAt: null };
    expect(approverIds(waiting({ cents: 15_000, ask }), staff)).toEqual([P.dir]);
  });
  it('approvers: nobody for a receipt that isn’t waiting', () => {
    expect(approverIds(missing(), staff)).toEqual([]);
    expect(approverIds(waiting({ status: 'approved' }), staff)).toEqual([]);
  });
  it('the screen ticks the holder for a receipt they owe, the approvers for one that waits', () => {
    expect(defaultGroupsFor('missing')).toEqual({ holder: true });
    expect(defaultGroupsFor('sent_back')).toEqual({ holder: true });
    expect(defaultGroupsFor('waiting')).toEqual({ approvers: true });
  });
});

describe('one email and one push per person', () => {
  it('groups every receipt a person gets', () => {
    const a = missing({ _id: id(101) }), b = missing({ _id: id(102), userId: P.rep2, location: 'Kent' });
    const batches = groupByRecipient([
      { expense: a, stage: 'day2', email: [P.rep, P.mgr], push: [P.rep] },
      { expense: b, stage: 'day3', email: [P.rep2, P.mgr], push: [P.mgr] }
    ]);
    const mgr = batches.find((x) => x.userId === P.mgr)!;
    expect(mgr.email.map((i) => i.expense)).toEqual([a, b]);
    expect(mgr.push.map((i) => i.expense)).toEqual([b]);
    expect(batches).toHaveLength(3);
  });
});

describe('one email per cardholder and the same people', () => {
  const a = missing({ _id: id(101) }), b = missing({ _id: id(102) }), c = missing({ _id: id(103), userId: P.rep2, holderName: 'Ray Ortiz', location: 'Kent' });
  it('puts a cardholder’s receipts for the same people in one email, the holder first', () => {
    const groups = groupForEmail([
      { expense: a, stage: 'manual', email: [P.mgr, P.rep, P.acct], push: [] },
      { expense: b, stage: 'manual', email: [P.rep, P.acct, P.mgr], push: [] },
      { expense: c, stage: 'manual', email: [P.rep2, P.mgr], push: [] }
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.to).toEqual([P.rep, P.mgr, P.acct]);
    expect(groups[0]!.items.map((i) => i.expense)).toEqual([a, b]);
    expect(groups[1]).toMatchObject({ holderId: P.rep2, to: [P.rep2, P.mgr] });
  });
  it('never shows a receipt to people it was not meant for (day 2 is the holder only, day 3 adds the rest)', () => {
    const groups = groupForEmail([
      { expense: a, stage: 'day2', email: [P.rep], push: [] },
      { expense: b, stage: 'day3', email: [P.rep, P.mgr, P.acct], push: [] }
    ]);
    expect(groups.map((g) => g.items.map((i) => i.expense))).toEqual([[a], [b]]);
  });
  it('leaves out a receipt nobody gets by email', () => {
    expect(groupForEmail([{ expense: a, stage: 'manual', email: [], push: [P.rep] }])).toEqual([]);
  });
});

describe('Send reminder by hand', () => {
  const today = pacificDay(NOW);
  const ACCT = { _id: P.acct, permissions: ['send_receipt_reminders', 'approve_receipts_accounting'] };
  const MGR = { _id: P.mgr, permissions: ['send_receipt_reminders', 'approve_receipts_second_branch'] };
  const team = new Set([P.rep, P.mgr]);
  it('Accounting and Admins about anyone', () => {
    expect(remindProblem(ACCT, missing({ userId: P.rep2 }), new Set(), today)).toBe('');
    expect(remindProblem({ ...ACCT, permissions: [...ACCT.permissions, 'approve_receipts_second_any'] }, missing({ userId: P.rep2 }), new Set(), today)).toBe('');
  });
  it('a manager only about their team', () => {
    expect(remindProblem(MGR, missing(), team, today)).toBe('');
    expect(remindProblem(MGR, missing({ userId: P.rep2 }), team, today)).toBe('Not on your team.');
    expect(remindProblem(MGR, missing({ userId: P.rep2 }), '*', today)).toBe('');
    expect(remindProblem({ ...MGR, permissions: ['send_receipt_reminders'] }, missing(), team, today)).toBe('Not yours to remind.');
  });
  it('never a voided or approved receipt, once a day, and only with the switch', () => {
    expect(remindProblem(ACCT, missing({ voidedAt: NOW }), '*', today)).toBe('It was voided.');
    expect(remindProblem(ACCT, waiting({ status: 'approved' }), '*', today)).toBe('It’s already approved.');
    expect(remindProblem(ACCT, missing({ reminders: { lastDay: today } }), '*', today)).toBe('A reminder was already sent today.');
    expect(remindProblem(ACCT, missing({ reminders: { lastDay: '2026-11-22' } }), '*', today)).toBe('');
    expect(remindProblem({ ...ACCT, permissions: [] }, missing(), '*', today)).toBe('You can’t send reminders.');
  });
  it('the day is Pacific', () => {
    expect(pacificDay(new Date('2026-11-24T05:00:00Z'))).toBe('2026-11-23');
    expect(pacificDay(new Date('2026-11-24T09:00:00Z'))).toBe('2026-11-24');
  });
  it('takes people out of the groups ticked', () => {
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, exclude: [P.mgr, P.mgr, ' ' + P.dir] }).value?.exclude).toEqual([P.mgr, P.dir]);
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, exclude: 'x' }).problems.exclude).toBeTruthy();
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, exclude: [5] }).problems.exclude).toBeTruthy();
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, exclude: Array.from({ length: 201 }, (_, i) => `u${i}`) }).problems.exclude).toMatch(/200/);
    const all = resolveGroups(['approvers'], waiting(), staff);
    expect(all).toContain(P.acct);
    expect(resolveGroups(['approvers'], waiting(), staff, { exclude: [P.acct] })).toEqual(all.filter((x) => x !== P.acct));
    // Everyone taken out: the reason says so, rather than "Nobody to remind".
    expect(nobodyReason(['accounting'], waiting(), staff, P.rep, [P.acct, P.acct2])).toMatch(/taken out/);
    expect(nobodyReason(['accounting'], waiting(), staff, P.rep, [])).toBe('Nobody to remind.');
  });
  it('tells the form the branch and whether every cardholder is an Admin', () => {
    expect(previewMeta([waiting()], staff)).toEqual({ branch: 'Seattle', adminHolder: false });
    expect(previewMeta([waiting(), waiting({ location: 'Kent' })], staff).branch).toBe('');
    expect(previewMeta([waiting({ userId: P.admin })], staff).adminHolder).toBe(true);
    expect(previewMeta([waiting({ userId: P.admin }), waiting()], staff).adminHolder).toBe(false);
    expect(previewMeta([], staff).adminHolder).toBe(false);
  });
  it('labels who was reached', () => {
    expect(reachedLabel(staff.byId.get(P.acct), false)).toBe('Accounting');
    expect(reachedLabel(staff.byId.get(P.admin), false)).toBe('Admin');
    expect(reachedLabel(staff.byId.get(P.mgr), false)).toBe('Branch manager');
    // A director holds the same switch as a manager, so reads the same: the label comes from what they can do, not their role's name.
    expect(reachedLabel(staff.byId.get(P.dir), false)).toBe('Branch manager');
    expect(reachedLabel(staff.byId.get(P.rep), false)).toBe('Staff');
    expect(reachedLabel(staff.byId.get(P.rep), true)).toBe('Cardholder');
    expect(reachedLabel(undefined, false)).toBe('Staff');
  });
  it('checks the body', () => {
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, push: false }).value)
      .toEqual({ ids: [id(1)], to: { holder: true }, email: true, push: false, message: '', exclude: [], extra: [] });
    expect(cleanRemindBody({ ids: [], to: {}, email: false, push: false }).problems).toMatchObject({ ids: expect.any(String), to: expect.any(String), how: expect.any(String) });
    expect(cleanRemindBody({ ids: Array.from({ length: 201 }, (_, i) => id(i + 1)), to: { holder: true }, email: true }).problems.ids).toMatch(/200/);
    expect(cleanRemindBody({ ids: ['nope'], to: { holder: true }, email: true }).problems.ids).toBeTruthy();
    expect(cleanRemindBody({ ids: [id(1)], to: { holder: true }, email: true, message: 'x'.repeat(301) }).problems.message).toBeTruthy();
    expect(cleanRemindBody({ ids: [id(1), id(1).toUpperCase()], to: { holder: 'yes', admins: true }, push: true }).value)
      .toMatchObject({ ids: [id(1)], to: { admins: true } });
  });
});

describe('words', () => {
  it('the history line', () => {
    expect(reminderHistory({ byName: 'Ann Count', names: ['Maria Lopez'], email: true, push: true, message: 'Please upload it' }))
      .toEqual({ by: 'Ann Count', action: 'sent a reminder', changes: 'to Maria Lopez · email + phone · “Please upload it”' });
    expect(reminderHistory({ byName: 'Easy Surfaces', names: ['A', 'B', 'C', 'D', 'E', 'F'], email: true, push: false, stage: 'day3' }).changes)
      .toBe('Missing receipt, day 3 · to A, B, C, D +2 more · email');
  });
  it('speaks to the cardholder and only copies the managers and Accounting (automatic day 2)', () => {
    const item = { expense: missing(), stage: 'day2' as const, email: [], push: [] };
    const own = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep, P.mgr, P.acct], items: [item], staff, now: NOW });
    expect(own).toMatchObject({ toIds: [P.rep], ccIds: [P.mgr, P.acct], greeting: 'Hi Maria,', actions: [], button: 'Open Credit Card Receipts' });
    expect(own.subject).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    expect(own.headline).toBe('Maria Lopez’s card receipt needs attention');
    expect(own.intro).toBe('Your CC Receipt from 11-20-2026 has had no receipt for two days. Please upload it in Credit Card Receipts.');
    expect(own.lines[0]).toMatch(/^Shell · \$61\.20 — 11-20-2026 · \d+ days · No receipt uploaded yet$/);
  });
  it('speaks to the managers when the cardholder is left out', () => {
    const item = { expense: missing(), stage: 'day2' as const, email: [], push: [] };
    const late = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.mgr, P.acct], items: [item, { ...item, stage: 'day3' }], staff });
    expect(late).toMatchObject({ toIds: [P.mgr, P.acct], ccIds: [], greeting: 'Hi Dana and Ann,' });
    expect(late.subject).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    expect(late.intro).toBe('Maria Lopez’s 2 CC Receipts from 11-20-2026 are missing a receipt.');
  });
  it('a by-hand reminder says who sent it, to the cardholder, with the rest copied', () => {
    const item = { expense: missing(), stage: 'manual' as const, email: [], push: [] };
    const w = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep, P.mgr, P.acct], items: [item, item], senderName: 'Karunakar', staff });
    expect(w.subject).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    expect(w.greeting).toBe('Hi Maria,');
    expect(w.intro).toBe('Karunakar sent you a reminder. You have 2 CC Receipts still pending from 11-20-2026. Please upload them in Credit Card Receipts.');
    expect(w.paras).toEqual(['Karunakar sent you a reminder.', 'You have **2 CC Receipts** still pending from 11-20-2026.', 'Please upload them in Credit Card Receipts.']);
    expect(andList(['A'])).toBe('A');
    expect(andList(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])).toBe('A, B, C, D, E, F and 2 others');
  });
  it('receipts waiting for approval speak to the approvers, not the cardholder', () => {
    const big = { cents: 16270 };
    const item = { expense: waiting(big), stage: 'manual' as const, email: [], push: [] };
    const w = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.acct, P.mgr], items: [item], senderName: 'Karunakar', staff });
    expect(w).toMatchObject({ toIds: [P.acct, P.mgr], ccIds: [], greeting: 'Hi Ann and Dana,', button: 'Review receipts', actions: [] });
    expect(w.intro).toBe('Karunakar sent a reminder. Maria Lopez’s CC Receipt from 11-20-2026 is waiting for approval.');
    expect(w.subject).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    // Someone who has nothing to approve is only copied.
    const small = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.acct, P.mgr], items: [{ ...item, expense: waiting() }], staff });
    expect(small).toMatchObject({ toIds: [P.acct], ccIds: [P.mgr], greeting: 'Hi Ann,' });
  });
  it('the cardholder and an approver together each get a line with their own part', () => {
    const items = [
      { expense: missing({ _id: id(101), date: '2026-11-10' }), stage: 'manual' as const, email: [], push: [] },
      { expense: missing({ _id: id(102), date: '2026-11-12' }), stage: 'manual' as const, email: [], push: [] },
      { expense: waiting({ _id: id(103), cents: 16270, date: '2026-11-24' }), stage: 'manual' as const, email: [], push: [] }
    ];
    const w = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep, P.mgr], items, senderName: 'Karunakar', staff });
    expect(w.toIds).toEqual([P.rep, P.mgr]);
    expect(w.greeting).toBe('Hi Maria and Dana,');
    expect(w.intro).toBe('Karunakar sent a reminder about Maria Lopez’s 3 CC Receipts from 11-10-2026 to 11-24-2026.');
    expect(w.actions).toEqual([
      { who: 'Maria', what: 'please upload the 2 with no receipt.' },
      { who: 'Dana', what: 'please review the receipt waiting for approval.' }
    ]);
    expect(w.subject).toBe('Maria Lopez · Pending CC Receipts from 11-10-2026 to 11-24-2026');
  });
  it('who has to act: the holder while it is missing, the approvers while it is waiting', () => {
    expect(actorsOf(missing(), staff)).toEqual([P.rep]);
    expect(actorsOf(waiting(), staff)).toEqual(expect.arrayContaining([P.acct, P.acct2, P.admin])); // Admins can stand in for Accounting
    expect(actorsOf(waiting(), staff)).not.toContain(P.rep);
    expect(actorsOf(missing({ status: 'approved' }), staff)).toEqual([]);
    const items = [{ expense: missing(), stage: 'manual' as const, email: [], push: [] }];
    expect(audienceOf([P.rep, P.mgr], items, staff)).toEqual({ toIds: [P.rep], ccIds: [P.mgr] });
    expect(audienceOf([P.mgr, P.acct], items, staff)).toEqual({ toIds: [P.mgr, P.acct], ccIds: [] });
  });
  it('the subject gives the oldest and newest receipt day', () => {
    const mk = (date: string | null) => ({ expense: missing({ date }), stage: 'manual' as const, email: [], push: [] });
    const subject = (dates: (string | null)[]) => reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.mgr], items: dates.map(mk), staff }).subject;
    expect(subject(['2026-11-30', '2026-11-02', '2026-11-15'])).toBe('Maria Lopez · Pending CC Receipts from 11-02-2026 to 11-30-2026');
    expect(subject(['2026-11-02'])).toBe('Maria Lopez · Pending CC Receipts on 11-02-2026');
    expect(subject([null, null])).toBe('Maria Lopez · Pending CC Receipts');
    // The name is left out when only the cardholder gets it.
    const mkDay = (date: string) => ({ expense: missing({ date }), stage: 'manual' as const, email: [], push: [] });
    expect(reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items: [mkDay('2026-11-02'), mkDay('2026-11-30')], staff }).subject).toBe('Pending CC Receipts from 11-02-2026 to 11-30-2026');
  });
  it('email rows carry the amount and a total only for several', () => {
    const item = { expense: missing(), stage: 'day2' as const, email: [], push: [] };
    const one = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.mgr], items: [item], now: NOW });
    expect(one.rows).toEqual([{ title: 'Shell', sub: '11-20-2026 · 3 days', note: 'No receipt uploaded yet', amount: '$61.20' }]);
    expect(one.total).toBe('');
    expect(reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.mgr], items: [item, item] }).total).toBe('$122.40');
  });

  it('names the bank in the opening words: split by bank when both are on it, once when it is one bank', () => {
    const mk = (issuer: string | undefined, merchant: string) => ({ expense: missing({ merchant, date: '2026-11-02', issuer } as never), stage: 'manual' as const, email: [], push: [] });
    const say = (items: ReturnType<typeof mk>[]) => reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items, senderName: 'Karunakar', now: NOW }).paras;
    const both = say([mk('amex', 'A'), mk('amex', 'B'), mk('encore', 'C')]);
    expect(both).toEqual(['Karunakar sent you a reminder.', 'You have **3 CC Receipts** still pending from 11-02-2026: 2 on Amex and 1 on Encore.', 'Please upload them in Credit Card Receipts.']);
    expect(say([mk('amex', 'A'), mk('amex', 'B')])![1]).toBe('You have **2 Amex CC Receipts** still pending from 11-02-2026.');
    expect(say([mk('encore', 'A')])![1]).toBe('You have **Encore CC Receipt** still pending from 11-02-2026.');
    // An automatic reminder has no sender: the bank is in the sentence, no "sent you a reminder" line.
    const auto = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items: [{ ...mk('amex', 'A'), stage: 'day2' as const }, { ...mk('encore', 'B'), stage: 'day2' as const }], now: NOW }).paras;
    expect(auto![0]).toBe('Your **2 Amex and Encore CC Receipts** from 11-02-2026 have had no receipt for two days.');
  });

  it('groups the receipts by bank, each group with its count and total, Amex first and unknown cards last', () => {
    const mk = (issuer: string | undefined, merchant: string, cents: number) => ({ expense: missing({ merchant, cents, date: '2026-11-02', issuer } as never), stage: 'manual' as const, email: [], push: [] });
    const w = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items: [mk('encore', 'B', 2000), mk('amex', 'A', 1000), mk(undefined, 'C', 500), mk('amex', 'A2', 250)], now: NOW });
    expect(w.groups!.map((g) => [g.heading, g.amount, g.rows.map((r) => r.title)])).toEqual([
      ['Amex · 2 receipts', '$12.50', ['A', 'A2']], ['Encore · 1 receipt', '$20.00', ['B']], ['Other cards · 1 receipt', '$5.00', ['C']]
    ]);
    // The bank is in the heading, not repeated on each row.
    expect(w.rows[0]!.sub).toBe('11-02-2026 · 21 days');
    // No receipt's bank known: no groups at all.
    expect(reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items: [mk(undefined, 'X', 100)], now: NOW }).groups).toBeUndefined();
    const push = reminderPushWords({ readerId: P.rep, items: [mk('encore', 'Costco', 100)] });
    expect(push.body).toContain('Costco (Encore)');
  });
  it('lists the oldest receipt first, with how many days old each is', () => {
    const mk = (date: string, merchant: string) => ({ expense: missing({ date, merchant }), stage: 'manual' as const, email: [], push: [] });
    const words = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.rep], items: [mk('2026-11-22', 'B'), mk('2026-11-02', 'A'), mk('2026-11-23', 'C')], now: NOW });
    expect(words.rows.map((r) => r.title)).toEqual(['A', 'B', 'C']);
    expect(words.rows.map((r) => r.sub.split(' · ')[1])).toEqual(['21 days', '1 day', undefined]);
    expect(words.rows.map((r) => r.note)).toEqual(['No receipt uploaded yet', 'No receipt uploaded yet', 'No receipt uploaded yet']);
    expect(oldestFirst([{ date: null }, { date: '2026-01-02' }, { date: '2026-01-01' }]).map((e) => e.date)).toEqual(['2026-01-01', '2026-01-02', null]);
    expect(ageOfDate('2026-11-22', NOW)).toBe('1 day');
    expect(ageOfDate('2026-11-23', NOW)).toBe('');
    expect(ageOfDate('2026-12-01', NOW)).toBe('');
    expect(ageOfDate(null, NOW)).toBe('');
  });
  it('a waiting receipt says which approval it is waiting for, the same for everyone', () => {
    const need = (over: Partial<ReminderExpense> = {}) =>
      reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.acct, P.mgr], staff, now: NOW, items: [{ expense: waiting(over), stage: 'manual' as const, email: [], push: [] }] }).rows[0]!.note;
    expect(need()).toBe('Waiting for Accounting');
    const big = { cents: 16270 };
    expect(need(big)).toBe('Waiting for Accounting and a manager or Admin');
    expect(need({ ...big, approval: decision(P.acct) })).toBe('Waiting for a manager or Admin ($150+)');
    const asked = { ask: { to: P.mgr, toName: 'Dana Whitfield', by: P.acct, byName: 'Ann Count', at: NOW, question: 'Which job?', answer: '', answeredAt: null } };
    expect(need(asked)).toBe('Waiting for Dana Whitfield to answer');
    // Without the staff list it keeps the plain wording.
    expect(reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.acct], now: NOW, items: [{ expense: waiting(), stage: 'manual' as const, email: [], push: [] }] }).rows[0]!.note)
      .toBe('Waiting for approval');
  });
  it('says when the sender is the only one in the groups, and names who each group means', () => {
    const solo = staffIndex(STAFF.filter((p) => p._id !== P.acct2));
    expect(nobodyReason(['accounting'], waiting(), solo, P.acct)).toMatch(/only person in the groups you picked/);
    expect(nobodyReason(['accounting'], waiting(), staff, P.rep)).toBe('Nobody to remind.');
    const pv = previewGroups([waiting()], solo, P.acct);
    expect(pv.accounting).toEqual({ names: [], ids: [], self: true });
    expect(pv.holder.names).toEqual(['Maria Lopez']);
  });
  it('a manual reminder carries who sent it and the note', () => {
    const item = { expense: waiting(), stage: 'manual' as const, email: [], push: [] };
    const words = reminderGroupEmailWords({ holderId: P.rep, recipientIds: [P.acct], items: [item], senderName: 'Dana Whitfield', message: 'Please look today' });
    expect(words.subject).toBe('Maria Lopez · Pending CC Receipts on 11-20-2026');
    expect(words.intro).toMatch(/Dana Whitfield/);
    expect(words.message).toBe('Please look today');
    expect(reminderPushWords({ readerId: P.acct, items: [item], senderName: 'Dana Whitfield' }))
      .toEqual({ title: 'Receipt reminder', body: 'Shell · $61.20 on 11-20-2026 — Maria Lopez’s receipt is waiting for approval (from Dana Whitfield)', path: '/sales?tab=card_receipts&receipt=000000000000000000000064' });
    expect(reminderPushWords({ readerId: P.rep, items: [{ ...item, expense: missing(), stage: 'day2' }, { ...item, expense: missing(), stage: 'day2' }] }).body)
      .toBe('2 charges need a receipt');
  });
  it('Approve holders get Send reminders once', () => {
    expect(RECEIPT_REMINDER_MIGRATION).toEqual([{ from: 'approve_card_receipts', grant: ['send_receipt_reminders'] }]);
  });
});

describe('a push about one receipt opens it (2026-12-17); about several, the page', () => {
  const PAGE = '/sales?tab=card_receipts';
  const one = (e: ReturnType<typeof waiting>, stage: 'manual' | 'day2' = 'manual') => ({ expense: e, stage, email: [], push: [] });
  it('a reminder about one receipt names it', () => {
    const e = waiting({ _id: 'a1b2c3d4e5f6a1b2c3d4e5f6' });
    expect(reminderPushWords({ readerId: P.acct, items: [one(e)] }).path).toBe(`${PAGE}&receipt=a1b2c3d4e5f6a1b2c3d4e5f6`);
  });
  it('a reminder about several, or about one with no usable id, stays the page', () => {
    const a = waiting({ _id: 'a1b2c3d4e5f6a1b2c3d4e5f6' }), b = waiting({ _id: 'b1b2c3d4e5f6a1b2c3d4e5f6' });
    expect(reminderPushWords({ readerId: P.acct, items: [one(a), one(b)] }).path).toBe(PAGE);
    expect(reminderPushWords({ readerId: P.acct, items: [one(waiting({ _id: 'not-an-id' }))] }).path).toBe(PAGE);
  });
  it('the statement notices do the same for one charge or one changed charge', async () => {
    const { statementNoticeWords, changedChargesNoticeWords } = await import('./receiptReminders.ts');
    const id = 'c1c2c3d4e5f6a1b2c3d4e5f6';
    expect(statementNoticeWords([{ id, date: '2026-11-20', merchant: 'SHELL', cents: 6120 }]).push.path).toBe(`${PAGE}&receipt=${id}`);
    expect(statementNoticeWords([{ id, date: '2026-11-20', merchant: 'SHELL', cents: 6120 }, { id, date: '2026-11-19', merchant: 'UBER', cents: 900 }]).push.path).toBe(PAGE);
    const change = { expenseId: id, merchant: 'SHELL', receiptDate: '2026-11-20', receiptCents: 6120, nowDate: '2026-11-21', nowCents: 6500 };
    expect(changedChargesNoticeWords([change]).push.path).toBe(`${PAGE}&receipt=${id}`);
    expect(changedChargesNoticeWords([change, change]).push.path).toBe(PAGE);
  });
});
