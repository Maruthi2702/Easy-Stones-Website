// The reminder rules in the shapes the main tests leave out: records with fields missing, bad request bodies, every sentence a waiting
// receipt can say to each reader, and the email / push words for odd lists (no dates, no merchant, long text, two banks, no bank).
import { describe, expect, it } from 'vitest';
import {
  actorsOf, andList, approvalStateOf, approverIds, audienceOf, bankNameOf, channelsLine, cleanRemindBody, groupByRecipient, groupForEmail, idOf, missingRecipients,
  missingStageOf, namesLine, pendingSubject, previewMeta, remindProblem, reminderGroupEmailWords, reminderHistory, reminderPushWords, staffIndex,
  statementNoticeWords, type Person, type ReminderExpense, type ReminderItem
} from './receiptReminders.ts';
import { withSwitches } from '../testing/receiptSwitches.ts';

const id = (n: number) => n.toString(16).padStart(24, '0');
const P = { rep: id(1), mgr: id(3), acct: id(5), admin: id(7), kent: id(9), bossRep: id(13), acct3: id(14) };
const STAFF: Person[] = ([
  { _id: P.rep, displayName: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', email: 'maria@x.test' },
  { _id: P.mgr, displayName: 'Dana Whitfield', role: 'manager', location: 'Seattle', email: 'dana@x.test' },
  { _id: P.acct, displayName: 'Ann Count', role: 'accounting', email: 'ann@x.test' },
  { _id: P.admin, displayName: 'Ada Min', role: 'admin', assignedLocations: ['*'], email: 'ada@x.test' },
  { _id: P.kent, displayName: 'Ken Boss', role: 'manager', location: 'Kent', email: 'ken@x.test' },
  { _id: P.acct3, displayName: 'Ann Other', role: 'accounting', email: 'ann2@x.test' },
  { _id: P.bossRep, displayName: 'Maria Other', role: 'sales_rep', location: 'Seattle', email: 'm2@x.test' }
]).map(withSwitches);
const staff = staffIndex(STAFF);
const NOW = new Date('2026-11-23T20:00:00Z');
const exp = (o: Partial<ReminderExpense> = {}): ReminderExpense => ({
  _id: id(100), userId: P.rep, holderName: 'Maria Lopez', merchant: 'Shell', cents: 6120, date: '2026-11-20', location: 'Seattle', status: 'waiting',
  voidedAt: null, reminders: {}, createdAt: '2026-11-20T10:00:00Z', ...o
});
const item = (e: ReminderExpense, stage: ReminderItem['stage'] = 'manual'): ReminderItem => ({ expense: e, stage, email: [], push: [] });

describe('records with fields missing', () => {
  it('idOf reads _id, then id, then nothing', () => {
    expect(idOf({ _id: 'a' })).toBe('a');
    expect(idOf({ id: 'b' })).toBe('b');
    expect(idOf(null)).toBe('');
    expect(idOf({})).toBe('');
  });
  it('a missing row with no created day or with a bad one is never due', () => {
    expect(missingStageOf(exp({ status: 'missing', createdAt: null }), NOW)).toBeNull();
    expect(missingStageOf(exp({ status: 'missing', createdAt: '' }), NOW)).toBeNull();
    expect(missingStageOf(exp({ status: 'missing', createdAt: '2026-11-01T00:00:00Z', reminders: null }), NOW)?.stage).toBe('day3');
  });
  it('an expense with nothing on it reads as an empty approval state', () => {
    const s = approvalStateOf({ status: 'waiting' }, staff);
    expect(s).toMatchObject({ userId: '', holderKind: null, location: '', cents: 0, approval: null, secondApproval: null, ask: null, addedById: null });
    expect(approvalStateOf(exp({ addedById: P.acct }), staff).addedById).toBe(P.acct);
  });
  it('the person who added a receipt is left out of its approvers unless they are Accounting', () => {
    const asRep = approverIds(exp({ addedById: P.kent, cents: 20000 }), staff);
    expect(asRep).not.toContain(P.kent);
    expect(approverIds(exp({ addedById: P.acct }), staff)).toContain(P.admin);
  });
  it('previewMeta over receipts with no location or cardholder', () => {
    expect(previewMeta([{ status: 'waiting' }, { status: 'waiting' }], staff)).toMatchObject({ branch: '' });
  });
  it('missingRecipients and the batches cope with a row that has no cardholder', () => {
    const due = { expense: exp({ userId: null, status: 'missing' }), stage: 'day2' as const, stamps: {} };
    expect(missingRecipients(due, staff).email).toEqual(expect.any(Array));
    expect(groupByRecipient([{ expense: exp({ userId: null }), stage: 'manual', email: [P.mgr], push: [] }])).toHaveLength(1);
    expect(groupForEmail([{ expense: exp({ userId: null }), stage: 'manual', email: [P.mgr], push: [] }])).toHaveLength(1);
  });
  it('a manager sender may remind about their team’s receipt but not another’s', () => {
    const mgr = { ...STAFF[1]!, permissions: [...STAFF[1]!.permissions!, 'send_receipt_reminders'] } as never;
    expect(remindProblem(mgr, exp({ userId: P.rep }), new Set([P.rep]), '2026-11-23')).toBe('');
    expect(remindProblem(mgr, exp({ userId: P.rep }), '*', '2026-11-23')).toBe('');
    expect(remindProblem(mgr, exp({ userId: P.kent }), new Set([P.rep]), '2026-11-23')).not.toBe('');
    expect(remindProblem(mgr, exp({ userId: null }), new Set([P.rep]), '2026-11-23')).not.toBe('');
  });
});

describe('cleanRemindBody refuses every bad body', () => {
  const ok = { ids: [id(1)], to: { holder: true }, email: true, push: false };
  it('nothing at all, ids that are not a list, a bad id, too many ids', () => {
    expect(cleanRemindBody(null).problems.ids).toBe('Pick at least one receipt.');
    expect(cleanRemindBody({ ...ok, ids: 'x' }).problems.ids).toBe('Pick at least one receipt.');
    expect(cleanRemindBody({ ...ok, ids: [null] }).problems.ids).toBe('A receipt id isn’t valid.');
    expect(cleanRemindBody({ ...ok, ids: Array.from({ length: 201 }, (_, i) => id(i + 1)) }).problems.ids).toBe('Pick at most 200 receipts.');
  });
  it('who to remind: nobody, a bad extra list, too many extra, a bad or too long exclude list', () => {
    expect(cleanRemindBody({ ...ok, to: null }).problems.to).toBe('Pick who to remind.');
    expect(cleanRemindBody({ ...ok, extra: 'x' }).problems.extra).toMatch(/list of ids/);
    expect(cleanRemindBody({ ...ok, extra: ['a', ''] }).problems.extra).toMatch(/list of ids/);
    expect(cleanRemindBody({ ...ok, extra: Array.from({ length: 51 }, (_, i) => `p${i}`) }).problems.extra).toBe('Add at most 50 people.');
    expect(cleanRemindBody({ ...ok, to: {}, extra: [' p1 ', 'p1'] }).value?.extra).toEqual(['p1']);
    expect(cleanRemindBody({ ...ok, exclude: 'x' }).problems.exclude).toMatch(/list of ids/);
    expect(cleanRemindBody({ ...ok, exclude: Array.from({ length: 201 }, (_, i) => `p${i}`) }).problems.exclude).toBe('Take out at most 200 people.');
    expect(cleanRemindBody({ ...ok, exclude: [' p1 ', 'p1'] }).value?.exclude).toEqual(['p1']);
  });
  it('how, and the message: not text, too long, trimmed', () => {
    expect(cleanRemindBody({ ...ok, email: false }).problems.how).toBe('Pick email, phone or both.');
    expect(cleanRemindBody({ ...ok, message: 5 }).problems.message).toBe('The message must be text.');
    expect(cleanRemindBody({ ...ok, message: 'x'.repeat(301) }).problems.message).toMatch(/under 300/);
    expect(cleanRemindBody({ ...ok, message: '  hi  ' }).value?.message).toBe('hi');
  });
});

describe('the words around a reminder', () => {
  it('the history says which day, quotes a message and shortens a long list of names', () => {
    expect(reminderHistory({ byName: 'Ann', names: ['A'], email: true, push: true, stage: 'day2' }).changes).toBe('Missing receipt, day 2 · to A · email + phone');
    expect(reminderHistory({ byName: 'Ann', names: ['A'], email: false, push: true, stage: 'day3', message: 'hurry' }).changes).toBe('Missing receipt, day 3 · to A · phone · “hurry”');
    expect(namesLine(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('a, b, c, d +2 more');
    expect(channelsLine(true, false)).toBe('email');
  });
  it('andList: none, one, two, and many with "other" singular and plural', () => {
    expect(andList([])).toBe('');
    expect(andList(['a'])).toBe('a');
    expect(andList(['a', 'b'])).toBe('a and b');
    expect(andList(['1', '2', '3', '4', '5', '6', '7'])).toBe('1, 2, 3, 4, 5, 6 and 1 other');
    expect(andList(['1', '2', '3', '4', '5', '6', '7', '8'])).toBe('1, 2, 3, 4, 5, 6 and 2 others');
  });
  it('bankNameOf names Amex and Encore and nothing else', () => {
    expect(bankNameOf(exp({ issuer: 'amex' }))).toBe('Amex');
    expect(bankNameOf(exp({ issuer: 'encore' }))).toBe('Encore');
    expect(bankNameOf(exp({ issuer: 'other' }))).toBe('');
  });
  it('the subject with no dates, one day, two days, and the cardholder first when others are copied', () => {
    expect(pendingSubject('Maria', [exp({ date: null })])).toBe('Pending CC Receipts');
    expect(pendingSubject('Maria', [exp({ date: '2026-11-20' }), exp({ date: '2026-11-20' })])).toBe('Pending CC Receipts on 11-20-2026');
    expect(pendingSubject('Maria', [exp({ date: '2026-11-02' }), exp({ date: '2026-11-24' })], true)).toBe('Maria · Pending CC Receipts from 11-02-2026 to 11-24-2026');
  });
  it('actorsOf: the holder for missing, drafts and sent back (nobody with no holder); approvers for waiting; nobody otherwise', () => {
    expect(actorsOf(exp({ status: 'draft' }))).toEqual([P.rep]);
    expect(actorsOf(exp({ status: 'missing', userId: null }))).toEqual([]);
    expect(actorsOf(exp({ status: 'waiting' }))).toEqual([]);
    expect(actorsOf(exp({ status: 'waiting' }), staff)).toContain(P.acct);
    expect(actorsOf(exp({ status: 'approved' }), staff)).toEqual([]);
  });
  it('audienceOf puts the actors To and the rest Cc, or everyone To when nobody acts', () => {
    const items = [item(exp({ status: 'missing' }))];
    expect(audienceOf([P.rep, P.mgr], items)).toEqual({ toIds: [P.rep], ccIds: [P.mgr] });
    expect(audienceOf([P.mgr], items)).toEqual({ toIds: [P.mgr], ccIds: [] });
  });
});

describe('what a waiting receipt says to each reader (the push body for one receipt)', () => {
  const push = (e: ReminderExpense, readerId: string) => reminderPushWords({ readerId, items: [item(e, 'manual')], staff }).body;
  const big = { cents: 20000 };
  it('an open question: asked of you, or of someone, named or not', () => {
    const ask = (to: string, toName = '') => ({ to, toName, by: P.acct, byName: 'Ann', at: NOW, question: 'q', answer: '', answeredAt: null });
    expect(push(exp({ ask: ask(P.mgr) }), P.mgr)).toContain('Needs your answer');
    expect(push(exp({ ask: ask(P.mgr, 'Dana') }), P.acct)).toContain('Maria Lopez’s receipt is waiting for Dana to answer');
    expect(push(exp({ ask: ask(P.mgr) }), P.rep)).toContain('Waiting for an answer to answer');
  });
  it('Accounting, a second approval from an Admin or the branch manager, and both', () => {
    expect(push(exp(), P.acct)).toContain('Needs your Accounting approval');
    expect(push(exp({ ...big, approval: { by: P.acct, byName: 'Ann', at: NOW, comment: '' } }), P.admin)).toContain('Needs your 2nd approval ($150+)');
    expect(push(exp(big), P.admin)).toContain('Needs your approval');
    expect(push(exp({ ...big, approval: { by: P.acct, byName: 'Ann', at: NOW, comment: '' } }), P.mgr)).toContain('Needs your 2nd approval ($150+)');
  });
  it('a receipt waiting on others is told as "Waiting for …" to the cardholder and "{name}’s receipt is waiting for …" to a stranger', () => {
    expect(push(exp(), P.rep)).toContain('Waiting for Accounting');
    expect(push(exp(big), P.rep)).toContain('Waiting for Accounting and a manager or Admin');
    expect(push(exp({ ...big, approval: { by: P.acct, byName: 'Ann', at: NOW, comment: '' } }), P.rep)).toContain('Waiting for a manager or Admin ($150+)');
    expect(push(exp(), P.kent)).toContain('Maria Lopez’s receipt is waiting for Accounting');
    expect(push(exp({ ...big, approval: { by: P.acct, byName: 'Ann', at: NOW, comment: '' } }), P.kent)).toContain('is waiting for a manager or Admin ($150+)');
  });
  it('a receipt with every approval, and one whose reader is not on the staff list', () => {
    const done = { by: P.acct, byName: 'Ann', at: NOW, comment: '' };
    expect(push(exp({ approval: done }), P.rep)).toContain('Waiting for approval');
    expect(push(exp({ approval: done }), P.kent)).toContain('Maria Lopez’s receipt is waiting for approval');
    expect(push(exp(), id(99))).toContain('is waiting for Accounting');
  });
  it('each other status for the cardholder and for someone else; a status with nothing to say', () => {
    expect(push(exp({ status: 'draft' }), P.rep)).toContain('Finish it and send it for approval');
    expect(push(exp({ status: 'draft' }), P.mgr)).toContain('hasn’t finished it');
    expect(push(exp({ status: 'sent_back' }), P.rep)).toContain('Fix it and send it again');
    expect(push(exp({ status: 'sent_back' }), P.mgr)).toContain('Sent back to Maria Lopez');
    expect(push(exp({ status: 'missing' }), P.mgr)).toContain('hasn’t uploaded the receipt');
    expect(push(exp({ status: 'approved' }), P.mgr)).not.toContain('—');
  });
  it('one receipt with no merchant, no date, a bank, and a long message from a sender', () => {
    const body = reminderPushWords({ readerId: P.rep, items: [item(exp({ merchant: '', date: null, issuer: 'amex', status: 'missing' }))], senderName: 'Ann' }).body;
    expect(body).toBe('A charge (Amex) · $61.20 — Upload the receipt (from Ann)'.replace(' — Upload the receipt (from Ann)', '') + ' — Upload the receipt (from Ann)');
    const long = reminderPushWords({ readerId: P.rep, items: [item(exp({ merchant: 'x'.repeat(80), status: 'missing' }))] }).body;
    expect(long).toContain('…');
  });
  it('several receipts: all of one holder’s missing ones need a receipt, others need attention, with the sender named', () => {
    const miss = [item(exp({ status: 'missing' }), 'day2'), item(exp({ status: 'missing', _id: id(101) }), 'day3')];
    expect(reminderPushWords({ readerId: P.rep, items: miss })).toMatchObject({ title: 'Receipt still missing', body: '2 charges need a receipt' });
    const mixed = [item(exp({ status: 'missing' }), 'day2'), item(exp({ status: 'draft', _id: id(101) }), 'day2')];
    expect(reminderPushWords({ readerId: P.rep, items: mixed })).toMatchObject({ title: 'Missing receipt', body: '2 card receipts need attention' });
    expect(reminderPushWords({ readerId: P.mgr, items: miss.map((i) => ({ ...i, stage: 'manual' as const })), senderName: 'Ann' })).toMatchObject({ title: 'Receipt reminder', body: '2 card receipts need attention (from Ann)' });
  });
});

describe('the one email', () => {
  const words = (items: ReminderItem[], recipientIds: string[], extra: Record<string, unknown> = {}) => reminderGroupEmailWords({ holderId: P.rep, recipientIds, items, staff, now: NOW, ...extra });
  it('a manual reminder to the cardholder alone: one receipt on one bank, then several on two banks', () => {
    const one = words([item(exp({ status: 'missing', issuer: 'amex' }))], [P.rep], { senderName: 'Ann' });
    expect(one.paras![0]).toBe('Ann sent you a reminder.');
    expect(one.intro).toContain('You have Amex CC Receipt still pending from 11-20-2026.');
    const two = words([item(exp({ status: 'missing', issuer: 'amex' })), item(exp({ status: 'missing', issuer: 'encore', _id: id(101), date: '2026-11-22' })), item(exp({ status: 'missing', issuer: 'amex', _id: id(102) }))], [P.rep], { senderName: 'Ann' });
    expect(two.intro).toContain('You have 3 CC Receipts still pending from 11-20-2026 to 11-22-2026: 2 on Amex and 1 on Encore.');
    expect(two.groups?.map((g) => g.heading)).toEqual(['Amex · 2 receipts', 'Encore · 1 receipt']);
  });
  it('an automatic day-2 and day-3 reminder says how long, and a draft or mixed list says "still pending"', () => {
    expect(words([item(exp({ status: 'missing' }), 'day2')], [P.rep]).intro).toContain('has had no receipt for two days');
    expect(words([item(exp({ status: 'missing' }), 'day3'), item(exp({ status: 'missing', _id: id(101) }), 'day3')], [P.rep]).intro).toContain('have had no receipt for three days');
    expect(words([item(exp({ status: 'draft' }), 'day2')], [P.rep]).intro).toContain('is still pending');
    expect(words([item(exp({ status: 'draft' }), 'day2'), item(exp({ status: 'draft', _id: id(101) }), 'day2')], [P.rep]).intro).toContain('are still pending');
    expect(words([item(exp({ status: 'draft' }))], [P.rep]).paras![0]).toContain('Your');
  });
  it('a manager copied without the cardholder, about waiting, missing and mixed receipts, with and without a sender', () => {
    expect(words([item(exp())], [P.acct], { senderName: 'Ann' }).intro).toContain('Ann sent a reminder. Maria Lopez’s 1 CC Receipt'.replace('1 CC Receipt', 'CC Receipt'));
    expect(words([item(exp({ status: 'missing' }), 'day2'), item(exp({ status: 'missing', _id: id(101) }), 'day2')], [P.mgr]).intro).toContain('are missing a receipt');
    expect(words([item(exp({ status: 'missing' }), 'day2'), item(exp({ _id: id(101) }), 'day2')], [P.mgr]).intro).toContain('are still pending');
    expect(words([item(exp())], [P.acct]).button).toBe('Review receipts');
    expect(words([item(exp({ status: 'draft' }))], [P.mgr]).button).toBe('Open Credit Card Receipts');
  });
  it('the cardholder and an approver together: a line each, approvers with the same count sharing one', () => {
    const e1 = item(exp({ status: 'sent_back' }));
    const e2 = item(exp({ status: 'waiting', _id: id(101) }));
    const both = words([e1, e2], [P.rep, P.acct, P.admin]);
    expect(both.actions![0]).toMatchObject({ who: 'Maria', what: 'please fix the one that needs you.' });
    expect(both.actions![1]!.what).toBe('please review the receipt waiting for approval.');
    const several = words([item(exp({ status: 'sent_back' })), item(exp({ status: 'sent_back', _id: id(101) })), item(exp({ _id: id(102) }), 'manual'), item(exp({ _id: id(103) }), 'manual')], [P.rep, P.acct]);
    expect(several.actions![0]!.what).toBe('please fix the 2 that need you.');
    expect(several.actions![1]!.what).toBe('please review the 2 waiting for approval.');
  });
  it('two recipients with the same first name are greeted by full name', () => {
    expect(words([item(exp())], [P.acct, P.acct3]).greeting).toBe('Hi Ann Count and Ann Other,');
  });
  it('a receipt with no dates, no merchant, no cents and no bank has plain rows and no bank groups', () => {
    const w = words([item(exp({ date: null, merchant: null, cents: null, status: 'missing', issuer: 'other' }))], [P.rep]);
    expect(w.rows[0]).toMatchObject({ title: 'A charge', sub: '', amount: '$0.00' });
    expect(w.groups).toBeUndefined();
    expect(w.headline).toBe('Maria Lopez’s card receipt needs attention');
  });
  it('a list with one bank and a card of another kind shows "Other cards" too, and a nameless holder falls back to the staff list', () => {
    const w = words([item(exp({ issuer: 'amex', status: 'missing', holderName: '' })), item(exp({ issuer: 'other', status: 'missing', _id: id(101), holderName: '' }))], [P.rep]);
    expect(w.groups?.map((g) => g.heading)).toEqual(['Amex · 1 receipt', 'Other cards · 1 receipt']);
    expect(w.headline).toContain('Maria Lopez: 2 card receipts need attention');
    expect(words([item(exp({ holderName: '' }))], [P.rep], { staff: undefined }).headline).toContain('The cardholder');
  });
});

describe('the statement notice', () => {
  it('one charge and several, with and without a day or a merchant', () => {
    const one = statementNoticeWords([{ date: '2026-11-20', merchant: 'Shell', cents: 6120 }]);
    expect(one.email.subject).toBe('Receipt needed: Shell $61.20');
    expect(one.push.body).toBe('Shell $61.20 on 11-20-2026 needs a receipt');
    const bare = statementNoticeWords([{ date: '', merchant: '', cents: 0 }]);
    expect(bare.push.body).toBe('A charge $0.00 needs a receipt');
    expect(bare.email.lines[0]).toBe('A charge · $0.00');
    const many = statementNoticeWords([{ date: '2026-11-20', merchant: 'A', cents: 100 }, { date: '', merchant: 'B', cents: 200 }]);
    expect(many.email.total).toBe('$3.00');
    expect(many.push.body).toBe('2 card charges need a receipt');
    expect(many.email.rows[1]!.sub).toBe('Upload the receipt');
  });
});
