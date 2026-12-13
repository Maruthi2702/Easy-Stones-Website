import { describe, expect, it } from 'vitest';
import {
  actionsOf, askIsOpen, byWaitFilter, categoryLabel, categoryText, chipShort, chipText, chipsShown, firstName, holderPeople, isPdfUrl, isTodo,
  reasonOf, reminderLine, remindDefaults, remindable, remindStatus, remindSummary, skipNote, statementState, statusBandOf, statusLine, visibleExpenses,
  waitCounts, NO_FILTERS, NO_ACTIONS
} from './cardReceiptsView';
import type { Category, Expense } from './types';

const exp = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1', userId: 'u1', holderName: 'Mia Ray', cardId: 'MIA12345', cardLabel: 'Amex ·· 2345', location: 'Seattle', issuer: 'amex',
  date: '2026-11-03', merchant: 'Costco', cents: 12345, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null,
  category: 'gas', subcategory: '', customerId: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false,
  receiptUrl: 'x', lostReason: '', status: 'approved', approval: null, sentBack: null, voided: null,
  createdAt: '', updatedAt: '', history: [], mine: true, canDecide: false, ...over
} as Expense);
const cats = [{ name: 'gas', label: 'Gas', subcategories: [{ name: 'truck', label: 'Truck' }] }] as unknown as Category[];

describe('category words', () => {
  it('labels a category, falls back to its name with spaces, or nothing', () => {
    expect(categoryLabel(cats, 'gas')).toBe('Gas');
    expect(categoryLabel(cats, 'office_supplies')).toBe('office supplies');
    expect(categoryLabel(cats, '')).toBe('');
  });
  it('joins the category and its type', () => {
    expect(categoryText(cats, { category: 'gas', subcategory: 'truck' })).toBe('Gas · Truck');
    expect(categoryText(cats, { category: 'gas' })).toBe('Gas');
  });
});

describe('visibleExpenses', () => {
  const list = [
    exp({ id: 'a', userId: 'u1', merchant: 'Costco', status: 'approved', onStatement: true }),
    exp({ id: 'b', userId: 'u2', holderName: 'Zed', merchant: 'Shell', category: 'fuel', status: 'waiting', issuer: 'encore', onStatement: false }),
    exp({ id: 'c', userId: 'u1', merchant: 'Void Co', voided: { at: '', by: '', reason: 'x' } })
  ];
  const ids = (r: Expense[]) => r.map((e) => e.id);

  it('leaves voided ones out and counts the tiles from what is left', () => {
    const r = visibleExpenses(list, NO_FILTERS, cats);
    expect(ids(r.base)).toEqual(['a', 'b']);
    expect(ids(r.rows)).toEqual(['a', 'b']);
  });
  it('narrows by people, category, bank and statement', () => {
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, people: ['u2'] }, cats).rows)).toEqual(['b']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, category: 'gas' }, cats).rows)).toEqual(['a']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, bank: 'encore' }, cats).rows)).toEqual(['b']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, statement: 'on' }, cats).rows)).toEqual(['a']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, statement: 'off' }, cats).rows)).toEqual(['b']);
  });
  it('the status tile narrows the rows but not the base', () => {
    const r = visibleExpenses(list, { ...NO_FILTERS, status: 'waiting' }, cats);
    expect(ids(r.base)).toEqual(['a', 'b']);
    expect(ids(r.rows)).toEqual(['b']);
  });
  it('searches merchant, holder, category label and location, ignoring case and spaces', () => {
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, search: '  COSTCO ' }, cats).rows)).toEqual(['a']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, search: 'zed' }, cats).rows)).toEqual(['b']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, search: 'gas' }, cats).rows)).toEqual(['a']);
    expect(ids(visibleExpenses(list, { ...NO_FILTERS, search: 'seattle' }, cats).rows)).toEqual(['a', 'b']);
    expect(visibleExpenses(list, { ...NO_FILTERS, search: 'nope' }, cats).rows).toEqual([]);
  });
  it('statementState is on only for a known match', () => {
    expect(statementState({ onStatement: true })).toBe('on');
    expect(statementState({ onStatement: false })).toBe('off');
    expect(statementState({ onStatement: null })).toBe('off');
    expect(statementState({})).toBe('off');
  });
});

describe('small readers', () => {
  it('knows a PDF by its name or its data address', () => {
    expect(isPdfUrl('/files/a.PDF')).toBe(true);
    expect(isPdfUrl('/files/a.pdf?x=1')).toBe(true);
    expect(isPdfUrl('data:application/pdf;base64,AAA')).toBe(true);
    expect(isPdfUrl('/files/a.jpg')).toBe(false);
  });
  it('statusLine says what is owed or why it came back, and nothing for other statuses', () => {
    expect(statusLine(exp({ status: 'sent_back', sentBack: { byName: 'Ann', comment: 'Wrong card' } as never }), cats)).toBe('“Wrong card” · Ann');
    expect(statusLine(exp({ status: 'approved' }), cats)).toBe('');
    expect(typeof statusLine(exp({ status: 'missing', receiptUrl: '' }), cats)).toBe('string');
    expect(typeof statusLine(exp({ status: 'draft', receiptUrl: '' }), cats)).toBe('string');
  });
  it('actions fill in what the server left out; reasons default to Accounting for a decider', () => {
    expect(actionsOf(exp())).toEqual(NO_ACTIONS);
    expect(actionsOf(exp({ actions: { sendBack: true } as never })).sendBack).toBe(true);
    expect(reasonOf(exp({ waitingReason: 'second' }))).toBe('second');
    expect(reasonOf(exp({ canDecide: true }))).toBe('accounting');
    expect(reasonOf(exp())).toBeNull();
    expect(askIsOpen(exp({ ask: { answeredAt: null } as never }))).toBe(true);
    expect(askIsOpen(exp({ ask: { answeredAt: 'x' } as never }))).toBe(false);
    expect(askIsOpen(exp())).toBe(false);
  });
  it('chips show only while waiting or approved, with their words', () => {
    const chips = [{ key: 'accounting', label: 'Accounting', done: true, by: 'Ann' }, { key: 'second', label: 'Manager', done: false, by: '' }] as never[];
    expect(chipsShown(exp({ status: 'waiting', chips }))).toHaveLength(2);
    expect(chipsShown(exp({ status: 'approved', chips }))).toHaveLength(2);
    expect(chipsShown(exp({ status: 'draft', chips }))).toEqual([]);
    expect(chipsShown(exp({ status: 'waiting' }))).toEqual([]);
    expect(chipText(chips[0] as never)).toBe('Accounting ✓ Ann');
    expect(chipText(chips[1] as never)).toBe('Manager — waiting');
    expect(typeof chipShort(chips[0] as never)).toBe('string');
    expect(firstName('  Mia  Ray ')).toBe('Mia');
    expect(firstName('')).toBe('');
  });
  it('to-do and remindable follow the status and voided', () => {
    expect(isTodo({ status: 'missing', voided: null })).toBe(true);
    expect(isTodo({ status: 'draft', voided: null })).toBe(true);
    expect(isTodo({ status: 'sent_back', voided: null })).toBe(true);
    expect(isTodo({ status: 'waiting', voided: null })).toBe(false);
    expect(isTodo({ status: 'missing', voided: { at: '', by: '', reason: '' } })).toBe(false);
    expect(remindable(exp({ status: 'waiting' }))).toBe(true);
    expect(remindable(exp({ status: 'approved' }))).toBe(false);
    expect(remindable(exp({ status: 'waiting', voided: { at: '', by: '', reason: '' } }))).toBe(false);
  });
});

describe('waiting filters', () => {
  const list = [
    exp({ id: 'a', status: 'waiting', waitingReason: 'accounting' }),
    exp({ id: 'b', status: 'waiting', waitingReason: 'second' }),
    exp({ id: 'c', status: 'waiting', waitingReason: 'asked' }),
    exp({ id: 'd', status: 'waiting' }),
    exp({ id: 'v', status: 'waiting', waitingReason: 'accounting', voided: { at: '', by: '', reason: '' } })
  ];
  it('counts each reason, skipping voided ones', () => {
    expect(waitCounts(list)).toEqual({ all: 4, accounting: 1, second: 1, asked: 1 });
  });
  it('filters by reason or returns a copy of everything', () => {
    expect(byWaitFilter(list, 'second').map((e) => e.id)).toEqual(['b']);
    const all = byWaitFilter(list, 'all');
    expect(all).toHaveLength(5);
    expect(all).not.toBe(list);
  });
});

describe('remindDefaults', () => {
  it('ticks the cardholder for unfinished receipts, the approvers for waiting ones, both for a mix', () => {
    expect(remindDefaults([exp({ status: 'missing' })])).toMatchObject({ holder: true, approvers: false });
    expect(remindDefaults([exp({ status: 'waiting' })])).toMatchObject({ holder: false, approvers: true });
    expect(remindDefaults([exp({ status: 'draft' }), exp({ status: 'waiting' })])).toMatchObject({ holder: true, approvers: true });
    expect(remindDefaults([exp({ status: 'approved' })])).toMatchObject({ holder: true, approvers: false });
  });
});

describe('reminderLine', () => {
  const today = '2026-12-10';
  it('says nothing without reminders', () => {
    expect(reminderLine(null, today)).toBe('');
    expect(reminderLine(undefined, today)).toBe('');
    expect(reminderLine({} as never, today)).toBe('');
  });
  it('says today, with or without who', () => {
    expect(reminderLine({ lastDay: today, lastByName: 'Maria' } as never, today)).toBe('Reminded today by Maria');
    expect(reminderLine({ lastDay: today } as never, today)).toBe('Reminded today');
  });
  it('says the day of an earlier one, from the day or the timestamp, and nothing when unreadable', () => {
    expect(reminderLine({ lastDay: '2026-11-23', lastByName: 'Maria' } as never, today)).toBe('Reminder sent Nov 23 by Maria');
    expect(reminderLine({ lastAt: '2026-11-21T12:00:00', lastDay: '2026-11-20' } as never, '')).toBe('Reminder sent Nov 21');
    expect(reminderLine({ lastDay: 'garbage' } as never, today)).toBe('');
  });
  it('falls back to the automatic ones, newest first', () => {
    expect(reminderLine({ missing2At: '2026-11-19T12:00:00', missing3At: '2026-11-20T12:00:00' } as never, today)).toBe('Automatic reminder sent Nov 20');
    expect(reminderLine({ missing2At: '2026-11-19T12:00:00' } as never, today)).toBe('Automatic reminder sent Nov 19');
    expect(reminderLine({ missing3At: 'nonsense' } as never, today)).toBe('');
  });
});

describe('holderPeople', () => {
  const list = [
    exp({ userId: 'u1', holderName: 'Mia Ray', location: 'Seattle' }),
    exp({ id: 'e2', userId: 'u1', holderName: 'Mia Ray', location: 'Seattle' }),
    exp({ id: 'e3', userId: 'u2', holderName: '', cardLabel: 'Amex ·· 9999', location: 'Atlanta' }),
    exp({ id: 'e4', userId: 'u3', holderName: '', cardLabel: '', location: '' })
  ];
  const staff = [
    { _id: 'u1', displayName: 'Mia Ray', location: 'Seattle', assignedLocations: ['Seattle', 'Atlanta'], isActive: true },
    { _id: 'u4', displayName: 'Hal Fox', location: 'Kent', isActive: false }
  ];
  it('lists each cardholder once, A–Z, naming them from staff, the receipt or the card', () => {
    const r = holderPeople(list, staff as never, { assignedLocations: ['Seattle'] } as never);
    expect(r.map((p) => p.id)).toEqual(['u2', 'u1', 'u3'].sort((a, b) => r.find((p) => p.id === a)!.label.localeCompare(r.find((p) => p.id === b)!.label)));
    expect(r.find((p) => p.id === 'u1')).toMatchObject({ label: 'Mia Ray', location: 'Seattle', inactive: false });
    expect(r.find((p) => p.id === 'u2')).toMatchObject({ label: 'Amex ·· 9999', location: 'Atlanta' });
    expect(r.find((p) => p.id === 'u3')).toMatchObject({ label: '', location: '' });
  });
  it('puts a person under the viewer\'s branch when they work at two, and the first otherwise', () => {
    const viewerAtlanta = holderPeople(list, staff as never, { assignedLocations: ['Atlanta'] } as never);
    expect(viewerAtlanta.find((p) => p.id === 'u1')!.location).toBe('Atlanta');
    const all = holderPeople(list, staff as never, { assignedLocations: ['*'] } as never);
    expect(all.find((p) => p.id === 'u1')!.location).toBe('Seattle');
  });
  it('adds cardholders with no receipt in view, once, under no branch', () => {
    const r = holderPeople([], staff as never, null, [{ id: 'u4', name: 'Hal Fox' }, { id: 'u4', name: 'Hal Fox' }, { id: 'u9', name: 'Una Who' }]);
    expect(r).toHaveLength(2);
    expect(r.find((p) => p.id === 'u4')).toMatchObject({ inactive: true });
    expect(r.find((p) => p.id === 'u9')).toMatchObject({ label: 'Una Who', location: '' });
  });
});

describe('statusBandOf: the remaining shapes', () => {
  const chips = [{ key: 'accounting', label: 'Accounting', done: false, by: '' }, { key: 'second', label: 'Manager', done: false, by: '' }] as never[];
  it('a question returned without approving goes back to Accounting', () => {
    const band = statusBandOf(exp({ status: 'waiting', chips, ask: { toName: 'Dana', byName: 'Ann', at: '2026-12-01T10:00:00Z', answeredAt: '2026-12-02T10:00:00Z', declined: true } as never, approval: null }), cats);
    expect(band).toMatchObject({ title: 'Waiting for Accounting', sub: 'Dana returned it without approving' });
  });
  it('waiting names the next step: Accounting by key, others by label, else approval', () => {
    expect(statusBandOf(exp({ status: 'waiting', chips }), cats)!.title).toBe('Waiting for Accounting');
    expect(statusBandOf(exp({ status: 'waiting', chips: [{ ...(chips[0] as object), done: true, by: 'Ann' }, chips[1]] as never }), cats)!.title).toBe('Waiting for Manager');
    expect(statusBandOf(exp({ status: 'waiting', chips: [] }), cats)!.title).toBe('Waiting for approval');
  });
  it('waiting with nothing done explains the rule, and a big receipt mentions the second approval', () => {
    expect(statusBandOf(exp({ status: 'waiting', chips: [], cents: 1000 }), cats)!.sub).toBe('Accounting approves every receipt');
    expect(statusBandOf(exp({ status: 'waiting', chips: [], cents: 20000 }), cats)!.sub).toBe('Over $150 also needs a second approval');
    expect(statusBandOf(exp({ status: 'waiting', chips: [], needsSecond: true }), cats)!.sub).toBe('Over $150 also needs a second approval');
  });
  it('approved without chips says it is locked; missing, draft and sent back each have their own', () => {
    expect(statusBandOf(exp({ status: 'approved' }), cats)).toMatchObject({ tone: 'ok', sub: 'Locked until it is reopened' });
    expect(statusBandOf(exp({ status: 'missing', receiptUrl: '' }), cats)).toMatchObject({ tone: 'back', title: 'Missing receipt' });
    expect(statusBandOf(exp({ status: 'draft', receiptUrl: '' }), cats)).toMatchObject({ tone: 'draft', title: 'Draft, not sent yet' });
    expect(statusBandOf(exp({ status: 'sent_back', sentBack: { byName: '', comment: '' } as never }), cats)!.title).toBe('An approver sent this back');
  });
  it('an unknown status has no band', () => {
    expect(statusBandOf(exp({ status: 'weird' }), cats)).toBeNull();
  });
});

describe('remind words: the remaining shapes', () => {
  it('names any other status by its capitalised word, or nothing', () => {
    expect(remindStatus({ status: 'approved' } as never)).toBe('Approved');
    expect(remindStatus({ status: '' } as never)).toBe('');
  });
  it('uses the status word for one nobody listed, and the singular forms for one receipt', () => {
    const s = remindSummary([{ status: 'draft', cents: 100, date: '2026-12-01' }, { status: 'missing', cents: 100, date: '2026-12-01' }, { status: 'sent_back', cents: 100, date: '2026-12-01' }, { status: 'odd', cents: 100, date: '2026-12-01' }] as never, new Date('2026-12-04T12:00:00Z'));
    expect(s.statuses.map((t) => t.text)).toEqual(['1 draft', '1 missing a receipt', '1 sent back', '1 odd']);
  });
});

describe('skipNote', () => {
  const today = '2026-12-10';
  it('is empty when nothing will be skipped', () => {
    expect(skipNote([{ status: 'missing', voided: null }], today)).toBe('');
    expect(skipNote([], today)).toBe('');
  });
  it('words one or several of each kind, and both together', () => {
    const reminded = { status: 'missing', voided: null, reminders: { lastDay: today } } as never;
    const approved = { status: 'approved', voided: null } as never;
    const voided = { status: 'missing', voided: { at: '', by: '', reason: '' } } as never;
    expect(skipNote([reminded], today)).toBe('1 was reminded today and will be skipped');
    expect(skipNote([reminded, reminded], today)).toBe('2 were reminded today and will be skipped');
    expect(skipNote([approved], today)).toBe('1 is approved and will be skipped');
    expect(skipNote([approved, voided], today)).toBe('2 are approved and will be skipped');
    expect(skipNote([reminded, approved], today)).toBe('2 will be skipped (1 reminded today, 1 approved)');
    expect(skipNote([reminded], '')).toBe('');
  });
});
