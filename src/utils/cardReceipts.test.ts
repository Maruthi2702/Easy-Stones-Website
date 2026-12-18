import { describe, it, expect } from 'vitest';
import {
  CARD_RECEIPTS, canOpenReceipts, categoryKey, cleanCategory, parseCents, formatMoney, usDate, shiftMonth, monthLabel, rangeProblem, inRange, rangeLabel, shortDay, MAX_RANGE_DAYS,
  suggestCardLabel, cleanCard, cleanExpense, missingFor, missingLine, statusAfterSave, mayStayIncomplete, holderMayEdit, changeSummary,
  OLDEST_DAYS, oldestDay, earliestDay, possibleRepeat, mergeIntoSaved, mergeableRepeat, repeatInfoOf, decisionProblem, statusTotals, exportRows, billMismatch, typedBillMismatch, billMismatchLine, receiptFilesOf, storedReceiptFiles, type CategoryLike
} from './cardReceipts.ts';

const CATS: CategoryLike[] = [
  { name: 'travel_lunch', label: 'Travel Lunch' },
  { name: 'customer_lunch', label: 'Customer Lunch', fields: { customer: true } },
  { name: 'software_and_subscriptions', label: 'Software & Subscriptions', fields: { recurring: true } },
  { name: 'travel', label: 'Travel', fields: { note: true } }
];
const TODAY = '2026-11-05';
const base = { date: '2026-10-03', merchant: "McDonald's, Kent", total: '14.32', category: 'travel_lunch', receiptUrl: 'https://res.cloudinary.com/x/r.webp' };

describe('categories', () => {
  it('stores a key made from the label that never needs to change', () => {
    expect(categoryKey('Software & Subscriptions')).toBe('software_and_subscriptions');
    expect(categoryKey('  Customer Lunch ')).toBe('customer_lunch');
  });
  it('needs a name not already on the list', () => {
    expect(cleanCategory({ label: '' }, []).problems.label).toBeTruthy();
    expect(cleanCategory({ label: 'fuel' }, [{ _id: 'a', label: 'Fuel' }]).problems.label).toMatch(/already/);
    expect(cleanCategory({ label: 'Fuel' }, [{ _id: 'a', label: 'Fuel' }], 'a').value?.label).toBe('Fuel');
    expect(cleanCategory({ label: 'Gifts', fields: { customer: true, note: 'yes', attendees: true, purpose: true } }, []).value?.fields)
      .toEqual({ customer: true, note: false, recurring: false });
    expect(cleanCategory({ label: 'Gifts', fields: { note: true } }, []).value?.fields)
      .toEqual({ customer: false, note: true, recurring: false });
  });
});

describe('money, dates, cards', () => {
  it('reads typed amounts into cents and refuses anything else', () => {
    expect(parseCents('$1,250.50')).toBe(125050);
    expect(parseCents('14.32')).toBe(1432);
    expect(parseCents('')).toBeNull();
    expect(parseCents('-3')).toBeNaN();
    expect(parseCents('1.234')).toBeNaN();
  });
  it('shows money and the card log’s date format', () => {
    expect(formatMoney(411694)).toBe('$4,116.94');
    expect(usDate('2026-10-03')).toBe('10-03-2026');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(monthLabel('2026-10')).toBe('October 2026');
  });
  it('checks a custom range: both days, in order, at most a year', () => {
    expect(rangeProblem('2026-10-01', '2026-10-31')).toBe('');
    expect(rangeProblem('2026-10-01', '2026-10-01')).toBe('');
    expect(rangeProblem('', '2026-10-31')).toMatch(/both days/i);
    expect(rangeProblem('2026-02-30', '2026-10-31')).toMatch(/both days/i);
    expect(rangeProblem('2026-11-01', '2026-10-31')).toMatch(/after/i);
    expect(rangeProblem('2025-11-30', '2026-11-29')).toBe('');
    expect(rangeProblem('2025-11-29', '2026-11-29')).toBe('');
    expect(rangeProblem('2025-11-28', '2026-11-29')).toMatch(/a year/i);
    expect(MAX_RANGE_DAYS).toBe(366);
  });
  it('puts a day in a range with both ends included, and words the range', () => {
    expect(inRange('2026-10-03', '2026-10-03', '2026-10-20')).toBe(true);
    expect(inRange('2026-10-20', '2026-10-03', '2026-10-20')).toBe(true);
    expect(inRange('2026-10-21', '2026-10-03', '2026-10-20')).toBe(false);
    expect(shortDay('2026-11-01')).toBe('Nov 1, 2026');
    expect(shortDay('2026-11-24')).toBe('Nov 24, 2026');
    expect(rangeLabel('2026-10-03', '2026-10-20')).toBe('Oct 3 – Oct 20, 2026');
    expect(rangeLabel('2025-12-20', '2026-01-05')).toBe('Dec 20, 2025 – Jan 5, 2026');
  });
  it('suggests the card ID accounting uses and checks a card', () => {
    expect(suggestCardLabel('Maruthi Ponugupati', '92069')).toBe('MARU92069');
    expect(cleanCard({ userId: 'u1', lastDigits: '92069', label: 'maru92069' }).value)
      .toEqual({ userId: 'u1', issuer: 'amex', lastDigits: '92069', label: 'MARU92069', amexName: '', location: '' });
    expect(cleanCard({ userId: 'u1', lastDigits: '92069', label: 'maru92069', amexName: '  maruthi   ponugupati ' }).value?.amexName).toBe('MARUTHI PONUGUPATI');
    // A card with no holder yet is fine only when allowed (Cards → Assign).
    expect(cleanCard({ lastDigits: '92069', label: 'MARU92069' }).problems.userId).toBe('Choose the cardholder');
    expect(cleanCard({ lastDigits: '92069', label: 'MARU92069' }, { allowUnassigned: true }).value?.userId).toBe('');
    expect(Object.keys(cleanCard({ lastDigits: '12', label: '' }).problems)).toEqual(['userId', 'lastDigits', 'label']);
  });
});

describe('an expense', () => {
  it('saves a complete one in cents', () => {
    const { value, missing } = cleanExpense({ ...base, tax: '1.35' }, { today: TODAY, categories: CATS });
    expect(value).toMatchObject({ cents: 1432, taxCents: 135, subtotalCents: null, category: 'travel_lunch' });
    expect(missing).toEqual({});
  });
  it('needs a date that has happened, a merchant and a total', () => {
    const { problems } = cleanExpense({ date: '2026-12-01', merchant: '', total: '0' }, { today: TODAY, categories: CATS });
    expect(Object.keys(problems).sort()).toEqual(['date', 'merchant', 'total']);
  });
  it('refuses a new or changed day more than a year back, and never one the receipt already carries', () => {
    const day = (date: string, currentDate = '') => cleanExpense({ ...base, date }, { today: TODAY, categories: CATS, currentDate }).problems.date;
    expect(oldestDay(TODAY)).toBe('2025-11-04');
    expect(OLDEST_DAYS).toBe(366);
    expect(day('2025-11-04')).toBeUndefined();                       // the oldest day still allowed
    expect(day('2025-11-03')).toBe('That day is over a year ago. Check the year');
    expect(day('2016-10-11')).toBe('That day is over a year ago. Check the year');
    expect(day('0026-10-11')).toBe('That day is over a year ago. Check the year');
    expect(day('2026-10-11')).toBeUndefined();
    // A saved receipt keeps its own old day through any edit; changing it to another old day is refused.
    expect(day('2024-03-02', '2024-03-02')).toBeUndefined();
    expect(day('2024-03-03', '2024-03-02')).toBe('That day is over a year ago. Check the year');
    // Future days still say so first.
    expect(day('2026-12-01')).toBe('That day hasn’t happened yet');
  });
  it('offers a picker a year back, or the saved receipt’s own older day', () => {
    expect(earliestDay(TODAY)).toBe('2025-11-04');
    expect(earliestDay(TODAY, '2026-01-02')).toBe('2025-11-04');
    expect(earliestDay(TODAY, '2024-03-02')).toBe('2024-03-02');
    expect(earliestDay(TODAY, 'nonsense')).toBe('2025-11-04');
  });
  it('keeps a statement refund negative whether or not the minus is typed; nothing else may be negative', () => {
    const refund = (total: string) => cleanExpense({ ...base, total }, { today: TODAY, categories: CATS, refund: true });
    expect(refund('-111.71').value).toMatchObject({ cents: -11171 });
    expect(refund('111.71').value).toMatchObject({ cents: -11171 });
    expect(refund('−111.71').value).toMatchObject({ cents: -11171 });
    expect(refund('0').problems.total).toBeTruthy();
    expect(refund('abc').problems.total).toBeTruthy();
    expect(cleanExpense({ ...base, total: '-111.71' }, { today: TODAY, categories: CATS }).problems.total).toBeTruthy();
  });
  it('says what’s missing when the receipt and category are left for later (the routes refuse it: no drafts)', () => {
    const { value, missing } = cleanExpense({ date: '2026-10-11', merchant: 'SP PARK', total: '12.85' }, { today: TODAY, categories: CATS });
    expect(value).toBeTruthy();
    expect(missingLine(missing)).toBe('Upload the receipt and pick a category');
  });
  it('asks a category’s extra fields and drops the ones another category doesn’t use', () => {
    const lunch = cleanExpense({ ...base, category: 'customer_lunch', customerId: '', recurring: true }, { today: TODAY, categories: CATS });
    expect(Object.keys(lunch.missing)).toEqual(['customer']);
    expect(lunch.value?.recurring).toBe(false);
    const travel = cleanExpense({ ...base, category: 'travel_lunch', customerId: 'c1' }, { today: TODAY, categories: CATS });
    expect(travel.value).toMatchObject({ customerId: '' });
  });
  it('a category that requires a note is incomplete until one is written', () => {
    const none = cleanExpense({ ...base, category: 'travel', note: '' }, { today: TODAY, categories: CATS });
    expect(none.missing).toEqual({ note: 'Add a note' });
    expect(missingLine(none.missing)).toBe('Add a note');
    expect(cleanExpense({ ...base, category: 'travel', note: '   ' }, { today: TODAY, categories: CATS }).missing).toEqual({ note: 'Add a note' });
    expect(cleanExpense({ ...base, category: 'travel', note: 'Hotel for the Boise show' }, { today: TODAY, categories: CATS }).missing).toEqual({});
    // Other categories never ask for one.
    expect(cleanExpense({ ...base, note: '' }, { today: TODAY, categories: CATS }).missing).toEqual({});
    expect(missingFor({ ...none.value!, note: '' }, CATS[3])).toEqual({ note: 'Add a note' });
  });
  it('keeps who attended / a purpose a receipt already carries, though nothing asks for them any more', () => {
    const old = cleanExpense({ ...base, category: 'customer_lunch', customerId: 'c1', attendees: ['A', 'B'], purpose: 'Quote review' }, { today: TODAY, categories: CATS });
    expect(old.value).toMatchObject({ attendees: ['A', 'B'], purpose: 'Quote review' });
    expect(Object.keys(old.missing)).toEqual([]);
  });
  it('takes a lost-receipt reason instead of a photo, never both', () => {
    const lost = cleanExpense({ ...base, receiptUrl: '', lostReason: 'Pump didn’t print one' }, { today: TODAY, categories: CATS });
    expect(lost.missing).toEqual({});
    const both = cleanExpense({ ...base, lostReason: 'x' }, { today: TODAY, categories: CATS });
    expect(both.value?.lostReason).toBe('');
    expect(cleanExpense({ ...base, receiptUrl: 'javascript:1' }, { today: TODAY, categories: CATS }).problems.receipt).toBeTruthy();
  });
  it('asks a lost-receipt reason to say something, but lets an old short one stay as it is (review B11)', () => {
    const lost = (reason: string, current = '') => cleanExpense({ ...base, receiptUrl: '', lostReason: reason }, { today: TODAY, categories: CATS, currentLostReason: current });
    expect(lost('x').problems.lostReason).toMatch(/at least 10/);
    expect(lost('x').value).toBeUndefined();
    expect(lost('Pump didn’t print one').problems.lostReason).toBeUndefined();
    expect(lost('lost', 'lost').problems.lostReason).toBeUndefined();
    expect(lost('lost it', 'lost').problems.lostReason).toBeTruthy();
  });
  it('refuses a category that left the list', () => {
    expect(cleanExpense({ ...base, category: 'gone' }, { today: TODAY, categories: CATS }).problems.category).toBeTruthy();
  });
  it('goes to the approver once complete; a sent-back one stays sent back until then', () => {
    expect(statusAfterSave(true)).toBe('waiting');
    // Incomplete never reaches here from a route (it is refused); an old row keeps the status it has.
    expect(statusAfterSave(false, 'draft')).toBe('draft');
    expect(statusAfterSave(false, 'sent_back')).toBe('sent_back');
    expect(statusAfterSave(false, 'missing', false)).toBe('missing');
    expect(mayStayIncomplete({ status: 'waiting' })).toBe(true);
    expect(mayStayIncomplete({ status: 'waiting', receiptUrl: 'https://x/y.jpg' })).toBe(false);
    expect(mayStayIncomplete({ status: 'draft' })).toBe(false);
    expect(mayStayIncomplete({ status: 'sent_back' })).toBe(false);
    expect(mayStayIncomplete({ status: 'draft', statementKind: 'fee' })).toBe(true);
    expect(mayStayIncomplete(null)).toBe(false);
    expect(holderMayEdit({ status: 'approved' })).toBe(false);
    expect(holderMayEdit({ status: 'sent_back' })).toBe(true);
    expect(holderMayEdit({ status: 'waiting', voided: new Date() })).toBe(false);
    // The first approval by anyone locks it for the holder.
    expect(holderMayEdit({ status: 'waiting', approval: null, secondApproval: null })).toBe(true);
    expect(holderMayEdit({ status: 'waiting', approval: { by: 'a' } })).toBe(false);
    expect(holderMayEdit({ status: 'waiting', secondApproval: { by: 'b' } })).toBe(false);
  });
  it('names what changed', () => {
    const { value } = cleanExpense({ ...base, total: '15.00' }, { today: TODAY, categories: CATS });
    expect(changeSummary({ ...value!, cents: 1432 }, value!)).toEqual(['total']);
  });
});

describe('the same receipt twice', () => {
  const saved = [{ id: 'a', userId: 'u1', date: '2026-10-09', cents: 9817 }, { id: 'b', userId: 'u2', date: '2026-10-09', cents: 9817 }];
  it('finds the cardholder’s expense with the same day and total, whatever the merchant says', () => {
    expect(possibleRepeat(saved, { userId: 'u1', date: '2026-10-09', cents: 9817 })?.id).toBe('a');
    expect(possibleRepeat(saved, { userId: 'u1', date: '2026-10-09', cents: 9900 })).toBeNull();
    expect(possibleRepeat(saved, { id: 'a', userId: 'u1', date: '2026-10-09', cents: 9817 })).toBeNull();
    expect(possibleRepeat([{ ...saved[0]!, voided: new Date() }], { userId: 'u1', date: '2026-10-09', cents: 9817 })).toBeNull();
  });
});

describe('updating the saved receipt from a repeat', () => {
  const clean = (over: Record<string, unknown> = {}) => cleanExpense({ ...base, ...over }, { today: TODAY, categories: CATS }).value!;
  const saved = clean({ merchant: 'SHELL OIL 5741', category: 'travel_lunch', note: 'Truck fill-up', receiptUrl: 'https://res.cloudinary.com/x/old.webp' });

  it('takes the new photo, total and category and keeps the merchant, day and note', () => {
    const incoming = clean({ merchant: 'Shell', total: '15.00', category: 'customer_lunch', customerId: 'c1', customerName: 'Cascade', note: 'other', receiptUrl: 'https://res.cloudinary.com/x/new.webp' });
    expect(mergeIntoSaved(saved, incoming)).toMatchObject({
      merchant: 'SHELL OIL 5741', date: saved.date, total: '15.00', category: 'customer_lunch', customerId: 'c1', customerName: 'Cascade',
      note: 'Truck fill-up', receiptUrl: 'https://res.cloudinary.com/x/new.webp', lostReason: ''
    });
  });
  it('keeps the saved category and customer when the new one has no category, and fills only a blank note', () => {
    const noCategory = clean({ category: '', note: 'from the photo' });
    expect(mergeIntoSaved({ ...saved, note: '' }, noCategory)).toMatchObject({ category: 'travel_lunch', note: 'from the photo' });
    expect(mergeIntoSaved(saved, noCategory)).toMatchObject({ category: 'travel_lunch', note: 'Truck fill-up' });
  });
  it('takes a read subtotal, tax and tip with the photo, else keeps its own', () => {
    const withBill = clean({ subtotal: '13.00', tax: '1.32', tip: '' });
    expect(mergeIntoSaved({ ...saved, subtotalCents: 999 }, withBill)).toMatchObject({ subtotal: '13.00', tax: '1.32', tip: '' });
    expect(mergeIntoSaved({ ...saved, subtotalCents: 999, taxCents: 50 }, clean({}))).toMatchObject({ subtotal: '9.99', tax: '0.50' });
  });
  it('never replaces a photo with a lost-receipt reason', () => {
    const lostOnly = clean({ receiptUrl: '', lostReason: 'The receipt went through the wash' });
    expect(mergeIntoSaved(saved, lostOnly)).toMatchObject({ receiptUrl: 'https://res.cloudinary.com/x/old.webp', lostReason: '' });
  });
  it('is allowed until the receipt is approved or voided', () => {
    for (const status of ['draft', 'waiting', 'sent_back', 'missing']) expect(mergeableRepeat({ status })).toBe(true);
    expect(mergeableRepeat({ status: 'approved' })).toBe(false);
    expect(mergeableRepeat({ status: 'waiting', voided: new Date() })).toBe(false);
  });
  it('tells the screen what it needs', () => {
    const row = { _id: 'e1', merchant: 'Shell', date: '2026-10-03', cents: 1432, status: 'waiting', approval: { by: 'x' } };
    expect(repeatInfoOf(row, { keepsApprovals: false, mayEdit: true })).toEqual({ id: 'e1', merchant: 'Shell', date: '2026-10-03', cents: 1432, status: 'waiting', canMerge: true, clearsApprovals: true });
    expect(repeatInfoOf(row, { keepsApprovals: true, mayEdit: true }).clearsApprovals).toBe(false);
    expect(repeatInfoOf(row, { keepsApprovals: false, mayEdit: false }).canMerge).toBe(false);
    expect(repeatInfoOf({ ...row, status: 'approved' }, { keepsApprovals: false, mayEdit: true }).canMerge).toBe(false);
  });
});

describe('more than one file for one payment (2026-11-30)', () => {
  const clean = (over: Record<string, unknown> = {}) => cleanExpense({ ...base, ...over }, { today: TODAY, categories: CATS });
  const file = (n: number) => `https://res.cloudinary.com/x/CardReceipts/img_${n}.webp`;

  it('keeps the other files in order, drops the first one repeated and any twice, and needs a first file', () => {
    const first = file(1);
    expect(clean({ receiptUrl: first, moreReceipts: [file(2), first, file(3), file(2)] }).value!.moreReceipts).toEqual([file(2), file(3)]);
    expect(clean({ receiptUrl: '', lostReason: 'The receipt went through the wash', moreReceipts: [file(2)] }).value!.moreReceipts).toEqual([]);
    expect(clean({}).value!.moreReceipts).toEqual([]);
  });
  it('takes five files at most in all, and only files this app stored', () => {
    const four = [file(2), file(3), file(4), file(5)];
    expect(clean({ receiptUrl: file(1), moreReceipts: four }).problems).toEqual({});
    expect(clean({ receiptUrl: file(1), moreReceipts: [...four, file(6)] }).problems.receipt).toMatch(/up to 5/);
    expect(clean({ receiptUrl: file(1), moreReceipts: ['javascript:alert(1)'] }).problems.receipt).toBeTruthy();
    expect(clean({ receiptUrl: file(1), moreReceipts: ['/api/card-receipts/files/img_1700000000001_0123456789abcdef01234567.webp'] }).problems).toEqual({});
  });
  it('lists every file, the first first, and reads either database’s stored list', () => {
    expect(receiptFilesOf({ receiptUrl: file(1), moreReceipts: [file(2)] })).toEqual([file(1), file(2)]);
    expect(receiptFilesOf({ receiptUrl: '', moreReceipts: [] })).toEqual([]);
    expect(storedReceiptFiles([{ url: file(2), hash: 'ab' }, file(3), { hash: 'x' }, null])).toEqual([{ url: file(2), hash: 'ab' }, { url: file(3), hash: '' }]);
    expect(storedReceiptFiles(undefined)).toEqual([]);
  });
  it('says in the history when files were added or taken off', () => {
    const before = clean({ receiptUrl: file(1) }).value!;
    expect(changeSummary(before, clean({ receiptUrl: file(1), moreReceipts: [file(2)] }).value!)).toEqual(['more receipt files']);
    expect(changeSummary(before, before)).toEqual([]);
  });
  it('keeps the saved receipt’s other files when a new upload updates it', () => {
    const saved = clean({ receiptUrl: file(1), moreReceipts: [file(2)] }).value!;
    const incoming = clean({ receiptUrl: file(3), moreReceipts: [file(4)] }).value!;
    expect(mergeIntoSaved(saved, incoming)).toMatchObject({ receiptUrl: file(3), moreReceipts: [file(2), file(4)] });
  });
  it('puts the other links in their own Excel column, after the ones accounting already uses', () => {
    const row = { date: '2026-10-07', location: 'Seattle', holderName: 'A', cardLabel: 'A1', merchant: 'Chevron', cents: 100, category: 'fuel', status: 'approved', receiptUrl: file(1), moreReceipts: [file(2), file(3)] };
    const [out] = exportRows([row], []);
    expect(out!['Receipt link']).toBe(file(1));
    expect(out!['More receipt links']).toBe(`${file(2)}\n${file(3)}`);
    expect(Object.keys(out!).at(-3)).toBe('More receipt links');
    expect(exportRows([{ ...row, moreReceipts: undefined }], [])[0]!['More receipt links']).toBe('');
  });
  it('says why no receipt was needed, in the last two columns', () => {
    const row = { date: '2026-10-07', location: 'Seattle', holderName: 'A', cardLabel: 'A1', merchant: 'Adobe', cents: 5999, category: 'fuel', status: 'approved' };
    const plain = exportRows([row], [])[0]!;
    expect([plain['No receipt reason'], plain['Marked no receipt by'], plain.Receipt]).toEqual(['', '', 'No']);
    const [marked] = exportRows([{ ...row, noReceipt: { label: 'Other', detail: 'Gate opener rent', byName: 'Ann Count' } }], []);
    expect(marked).toMatchObject({ Receipt: 'Not needed', 'No receipt reason': 'Other: Gate opener rent', 'Marked no receipt by': 'Ann Count' });
    expect(Object.keys(marked!).slice(-2)).toEqual(['No receipt reason', 'Marked no receipt by']);
  });
});

describe('approval', () => {
  it('approves only a waiting one, and a lost receipt only with a comment', () => {
    expect(decisionProblem('approve', { status: 'waiting' }, '')).toBe('');
    expect(decisionProblem('approve', { status: 'waiting', lostReason: 'lost' }, '')).toMatch(/comment/);
    expect(decisionProblem('approve', { status: 'waiting', lostReason: 'lost' }, 'OK, delivery run')).toBe('');
    expect(decisionProblem('send_back', { status: 'waiting' }, ' ')).toMatch(/fixing/);
    expect(decisionProblem('approve', { status: 'draft' }, 'x')).toBeTruthy();
    expect(decisionProblem('approve', { status: 'approved' }, 'x')).toMatch(/already/);
  });
});

describe('totals and the export', () => {
  const list = [
    { status: 'approved', cents: 1432, userId: 'u1' },
    { status: 'waiting', cents: 11579, userId: 'u1' },
    { status: 'draft', cents: 5729, userId: 'u2' },
    { status: 'waiting', cents: 100, userId: 'u3', voided: new Date() }
  ];
  it('counts by status, voided ones left out', () => {
    const t = statusTotals(list);
    expect(t.byStatus.waiting).toEqual({ count: 1, cents: 11579 });
    expect([t.count, t.cents, t.holders, t.open]).toEqual([3, 18740, 2, 2]);
  });
  it('starts with the card log’s six columns, in its format', () => {
    const [row] = exportRows([{
      date: '2026-10-07', location: 'Seattle', holderName: 'Maruthi Ponugupati', cardLabel: 'MARU92069', merchant: 'Chevron',
      cents: 12500, category: 'fuel', status: 'waiting', lostReason: 'Pump didn’t print one'
    }], [{ name: 'fuel', label: 'Fuel' }]);
    expect(Object.keys(row!).slice(0, 6)).toEqual(['Transaction Date', 'Location', 'C C Holder Name', 'Credit Card Number', 'Description', 'Spent Amount']);
    expect(row).toMatchObject({ 'Transaction Date': '10-07-2026', Location: 'SEATTLE', 'C C Holder Name': 'MARUTHI PONUGUPATI', Description: 'CHEVRON', 'Spent Amount': 125, Category: 'Fuel', Receipt: 'Lost: Pump didn’t print one' });
  });
  it('names the bank after the six columns, and only when it is known', () => {
    const base = { date: '2026-10-07', location: 'Seattle', holderName: 'A', cardLabel: 'A1', merchant: 'Chevron', cents: 100, category: 'fuel', status: 'approved' };
    const cols = (e: object) => Object.keys(exportRows([e as never], [])[0]!);
    expect(cols({ ...base, issuer: 'encore' }).slice(5, 8)).toEqual(['Spent Amount', 'Bank', 'Category']);
    expect(exportRows([{ ...base, issuer: 'encore' }], [])[0]!.Bank).toBe('Encore');
    expect(exportRows([{ ...base, issuer: 'amex' }], [])[0]!.Bank).toBe('Amex');
    expect(exportRows([base], [])[0]!.Bank).toBe('');
  });
  it('filters by bank: none picked keeps all, and an expense with no bank is Amex’s', async () => {
    const { onBank } = await import('./cardReceipts');
    expect(onBank({ issuer: 'encore' }, '')).toBe(true);
    expect(onBank({ issuer: 'encore' }, 'encore')).toBe(true);
    expect(onBank({ issuer: 'encore' }, 'amex')).toBe(false);
    expect(onBank({}, 'amex')).toBe(true);
    expect(onBank({}, 'encore')).toBe(false);
  });
  it('keeps Export and Export all as two switches', () => {
    expect(CARD_RECEIPTS.EXPORT_ALL).toBe('export_all_card_receipts');
    expect(CARD_RECEIPTS.EXPORT_ALL).not.toBe(CARD_RECEIPTS.EXPORT);
    expect(canOpenReceipts({ permissions: [CARD_RECEIPTS.EXPORT_ALL] })).toBe(false);
  });
  it('opens the page with any of its switches', () => {
    expect(canOpenReceipts({ permissions: [CARD_RECEIPTS.APPROVE] })).toBe(true);
    expect(canOpenReceipts({ permissions: [CARD_RECEIPTS.EXPORT] })).toBe(false);
  });
});

describe('isBigReceipt', () => {
  it('marks only receipts strictly over $150', async () => {
    const { isBigReceipt } = await import('./cardReceipts');
    expect(isBigReceipt(14999)).toBe(false);
    expect(isBigReceipt(15000)).toBe(true);
    expect(isBigReceipt(null)).toBe(false);
  });
});

describe('billMismatch', () => {
  it('says nothing until a subtotal is there, or when the parts add up', () => {
    expect(billMismatch({ cents: 4320, subtotalCents: null, taxCents: 300 })).toBeNull();
    expect(billMismatch({ cents: 4320, subtotalCents: 3820, taxCents: 300, tipCents: 200 })).toBeNull();
    expect(billMismatch({ cents: 4120, subtotalCents: 4120 })).toBeNull();
    expect(billMismatch({ cents: null, subtotalCents: 4120 })).toBeNull();
  });
  it('flags parts that don’t add up to the total (a missing tax or tip is 0)', () => {
    expect(billMismatch({ cents: 4320, subtotalCents: 3820, taxCents: 300 })).toEqual({ sum: 4120, total: 4320 });
    expect(billMismatchLine(billMismatch({ cents: 4320, subtotalCents: 3820, taxCents: 300 })))
      .toBe('Subtotal, fees, tax and tip add up to $41.20, not the total of $43.20. Check them.');
    expect(billMismatchLine(null)).toBe('');
  });
  it('counts fees: a delivery receipt (Tacoria, 2026-11-25) adds up', () => {
    // 61.75 + 2.99 delivery + 6.18 service fee + 4.74 tax = 75.66
    expect(billMismatch({ cents: 7566, subtotalCents: 6175, feesCents: 917, taxCents: 474 })).toBeNull();
    expect(billMismatch({ cents: 7566, subtotalCents: 6175, taxCents: 474 })).toEqual({ sum: 6649, total: 7566 });
    expect(typedBillMismatch({ total: '75.66', subtotal: '61.75', fees: '9.17', tax: '4.74', tip: '' })).toBeNull();
    expect(typedBillMismatch({ total: '75.66', subtotal: '61.75', fees: '', tax: '4.74', tip: '' })).toEqual({ sum: 6649, total: 7566 });
  });
  it('reads the typed form, leaving out what isn’t money yet', () => {
    expect(typedBillMismatch({ total: '43.20', subtotal: '38.20', tax: '3.00', tip: '' })).toEqual({ sum: 4120, total: 4320 });
    expect(typedBillMismatch({ total: '43.20', subtotal: '38.20', tax: '3.00', tip: '2' })).toBeNull();
    expect(typedBillMismatch({ total: '43.20', subtotal: 'abc', tax: '3.00', tip: '' })).toBeNull();
    expect(typedBillMismatch({ total: '', subtotal: '38.20', tax: '', tip: '' })).toBeNull();
  });
});

describe('the export’s Statement month column (2026-12-11)', () => {
  const base = { date: '2026-10-27', location: 'Seattle', holderName: 'A', cardLabel: 'A1', merchant: 'Chevron', cents: 4000, category: 'gas', status: 'approved' };
  it('is added, last, only when the server asked for it', () => {
    expect(Object.keys(exportRows([base], [])[0]!)).not.toContain('Statement month');
    const [row] = exportRows([{ ...base, statementMonth: '2026-11' }], []);
    expect(row!['Statement month']).toBe('November 2026');
    expect(Object.keys(row!).at(-1)).toBe('Statement month');
  });
  it('is blank for a receipt no statement line answers', () => {
    expect(exportRows([{ ...base, statementMonth: '' }], [])[0]!['Statement month']).toBe('');
  });
});
