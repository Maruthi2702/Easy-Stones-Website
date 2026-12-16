// cardReceipts.ts rules in the shapes the main tests leave out: records with missing fields, blank and doubled names, the cards of other banks,
// a stored URL of the wrong shape, and each way a decision is refused.
import { describe, expect, it } from 'vitest';
import {
  categoryKey, chooseCard, cleanCard, cleanCategory, cleanSubcategories, decisionProblem, deleteReasonProblem, exportRows, fieldsOf, isReceiptFolderUrl, issuerName,
  parseCents, possibleRepeat, privateReceiptNameOf, privateReceiptUrlOfKey, repeatInfoOf, startingSubcategories, statusAfterSave, subLabel, suggestCardLabel, usDate
} from './cardReceipts.ts';

const CAT = { name: 'meals', label: 'Meals', order: 0, active: true, fields: { customer: false, note: false, recurring: false },
  subcategories: [{ name: 'team', label: 'Team lunch', active: true, isDefault: true, fields: { customer: true, note: false, recurring: false } }] } as never;

describe('categories and their types', () => {
  it('fieldsOf: no category, a type that adds a field, and a type that is not there', () => {
    expect(fieldsOf(null)).toEqual({ customer: false, note: false, recurring: false });
    expect(fieldsOf(CAT, 'team')).toMatchObject({ customer: true });
    expect(fieldsOf(CAT, 'gone')).toMatchObject({ customer: false });
    expect(fieldsOf({ name: 'x', label: 'x', order: 0, active: true, fields: {} } as never, 'team')).toMatchObject({ customer: false });
  });
  it('subLabel: nothing, the type’s label, and an unknown name made readable', () => {
    expect(subLabel(CAT, '')).toBe('');
    expect(subLabel(CAT, 'team')).toBe('Team lunch');
    expect(subLabel(CAT, 'big_lunch')).toBe('big lunch');
    expect(subLabel(null, 'x_y')).toBe('x y');
  });
  it('categoryKey: nothing, symbols and an ampersand', () => {
    expect(categoryKey('')).toBe('');
    expect(categoryKey(undefined as never)).toBe('');
    expect(categoryKey('  Food & Drink!! ')).toBe('food_and_drink');
  });
  it('startingSubcategories: with none, and with their fields', () => {
    expect(startingSubcategories({ subcategories: undefined } as never)).toEqual([]);
    const out = startingSubcategories({ subcategories: [{ label: 'A', fields: { customer: true } }, { label: 'B' }] } as never);
    expect(out[0]).toMatchObject({ name: 'a', isDefault: true, fields: { customer: true, note: false } });
    expect(out[1]).toMatchObject({ name: 'b', isDefault: false });
  });
  it('cleanSubcategories: not a list, holes, no name, the same name twice, a name taken and no default chosen', () => {
    expect(cleanSubcategories('x').value).toEqual([]);
    const r = cleanSubcategories([null, { label: '  ' }, { label: 'A' }, { label: 'a' }, { label: '!!!', active: false }, { label: 'B', name: 'old', isDefault: true, fields: { note: true } }], [{ name: 'old', label: 'Old', active: true } as never]);
    expect(r.problems.subcategories).toBeTruthy();
    expect(r.value.map((s) => s.name)).toEqual(['a', 'type', 'old']);
    expect(r.value.find((s) => s.name === 'old')).toMatchObject({ isDefault: true, fields: { note: true } });
    const clash = cleanSubcategories([{ label: 'Old' }, { label: 'Old 2', name: 'old' }], [{ name: 'old', label: 'Old', active: true } as never]);
    expect(clash.value.map((s) => s.name)).toEqual(['old_2', 'old']);
    expect(cleanSubcategories([{ label: 'X', active: false }]).value[0]!.isDefault).toBe(false);
  });
  it('cleanCategory: no label, a name already used, a missing body and types left as they were', () => {
    expect(cleanCategory({}, []).problems.label).toBe('Enter a name');
    expect(cleanCategory({ label: 'Meals' }, [{ label: 'meals', _id: 'x' }]).problems.label).toBe('That name is already on the list');
    expect(cleanCategory({ label: 'Meals' }, [{ label: 'meals', _id: 'x' }], 'x').value?.label).toBe('Meals');
    const keep = cleanCategory({ label: 'Meals' }, [], undefined, [{ name: 'team', label: 'Team', active: false, isDefault: true, fields: { note: true } } as never]);
    expect(keep.value?.subcategories[0]).toMatchObject({ name: 'team', active: false, isDefault: true });
    expect(cleanCategory({ label: 'Meals', subcategories: [{ label: '' }] }, []).problems.subcategories).toBe('Every type needs a name');
  });
});

describe('money, dates, cards', () => {
  it('parseCents: blank, a sum over the cap, and bad text', () => {
    expect(parseCents('')).toBeNull();
    expect(parseCents('999999999')).toBeNaN();
    expect(parseCents('abc')).toBeNaN();
    expect(parseCents('$1,250.50')).toBe(125050);
  });
  it('usDate leaves what is not a day as it is; issuerName names every kind; suggestCardLabel copes with nothing', () => {
    expect(usDate('soon')).toBe('soon');
    expect(usDate('2026-11-05')).toBe('11-05-2026');
    expect(issuerName('encore')).toBe('Encore');
    expect(issuerName('other')).toBe('Other card');
    expect(issuerName('amex')).toBe('Amex');
    expect(suggestCardLabel(undefined as never, undefined as never)).toBe('');
    expect(suggestCardLabel('Maruthi P.', '9-2069-0')).toBe('MARU20690');
  });
  it('cleanCard: each issuer, nothing at all, and an unassigned card', () => {
    expect(cleanCard({}).problems).toMatchObject({ userId: 'Choose the cardholder' });
    expect(cleanCard({ userId: 'u', issuer: 'other', lastDigits: '12345', label: 'ab c-12' }).value).toMatchObject({ issuer: 'other', label: 'ABC-12' });
    expect(cleanCard({ userId: 'u', issuer: 'encore', lastDigits: '1234', label: 'ABC1234' }).value?.issuer).toBe('encore');
    expect(cleanCard({ lastDigits: '1234', label: 'ABC1234' }, { allowUnassigned: true }).value?.userId).toBe('');
    expect(cleanCard({ userId: 'u', lastDigits: '12', label: '!' }).problems).toMatchObject({ lastDigits: expect.any(String), label: expect.any(String) });
  });
  it('chooseCard: none, the first, the one asked for, and one that is not theirs', () => {
    const cards = [{ _id: 'a' }, { _id: 'b' }];
    expect(chooseCard([], 'a')).toEqual({ card: null, problem: '' });
    expect(chooseCard(cards, undefined).card).toBe(cards[0]);
    expect(chooseCard(cards, 'b').card).toBe(cards[1]);
    expect(chooseCard(cards, 'zzz').problem).toBe('Choose one of your cards.');
  });
});

describe('statuses, links and decisions', () => {
  it('statusAfterSave: a missing row with no proof stays missing; nothing before means waiting', () => {
    expect(statusAfterSave(false, 'missing', false)).toBe('missing');
    expect(statusAfterSave(false, undefined)).toBe('waiting');
    expect(statusAfterSave(false, 'sent_back')).toBe('sent_back');
    expect(statusAfterSave(true, 'sent_back')).toBe('waiting');
  });
  it('the private receipt name and link helpers refuse what is not one of ours', () => {
    expect(privateReceiptNameOf(null)).toBe('');
    expect(privateReceiptNameOf('/api/card-receipts/files/nope')).toBe('');
    expect(privateReceiptUrlOfKey('other/thing.jpg')).toBe('');
    expect(privateReceiptUrlOfKey('private/CardReceipts/nope')).toBe('');
    expect(isReceiptFolderUrl(5)).toBe(false);
    expect(isReceiptFolderUrl('https://cdn.test/CardReceipts/a.jpg?x=1')).toBe(true);
    expect(isReceiptFolderUrl('https://cdn.test/Other/a.jpg')).toBe(false);
  });
  it('deleteReasonProblem: nothing, short and enough', () => {
    expect(deleteReasonProblem(undefined)).not.toBe('');
    expect(deleteReasonProblem('abc')).not.toBe('');
    expect(deleteReasonProblem('a whole reason')).toBe('');
  });
  it('possibleRepeat ignores a voided one and itself, and reads _id', () => {
    const base = { userId: 'u', date: '2026-11-05', cents: 100 };
    expect(possibleRepeat([{ ...base, _id: 'x', voided: { at: 1 } }], { ...base })).toBeNull();
    expect(possibleRepeat([{ ...base, id: 'x' }], { ...base, id: 'x' })).toBeNull();
    expect(possibleRepeat([{ ...base, _id: 'y' }], { ...base, id: 'x' })?._id).toBe('y');
  });
  it('repeatInfoOf reads an _id and fills what is blank', () => {
    expect(repeatInfoOf({ _id: 'q' }, { keepsApprovals: false, mayEdit: true })).toMatchObject({ id: 'q', merchant: '', date: '', cents: 0, status: '' });
    expect(repeatInfoOf({ id: 'z', approval: {}, status: 'waiting' }, { keepsApprovals: false, mayEdit: true })).toMatchObject({ id: 'z', clearsApprovals: true });
    expect(repeatInfoOf({ id: 'z', approval: {}, status: 'waiting' }, { keepsApprovals: true, mayEdit: true }).clearsApprovals).toBe(false);
  });
  it('decisionProblem: voided, approved, not waiting, no comment, a lost receipt', () => {
    expect(decisionProblem('approve', { status: 'waiting', voided: true }, '')).toMatch(/voided/);
    expect(decisionProblem('approve', { status: 'approved' }, '')).toMatch(/already approved/);
    expect(decisionProblem('approve', { status: 'draft' }, '')).toMatch(/isn’t waiting/);
    expect(decisionProblem('send_back', { status: 'waiting' }, ' ')).toMatch(/what needs fixing/);
    expect(decisionProblem('approve', { status: 'waiting', lostReason: 'x' }, '')).toMatch(/lost receipt/);
    expect(decisionProblem('approve', { status: 'waiting' }, '')).toBe('');
  });
});

describe('exportRows for a bare record', () => {
  it('leaves blanks where the record has nothing, and words a no-receipt mark with and without detail', () => {
    const [r] = exportRows([{ status: 'weird', cents: 100, date: '2026-11-05' } as never], []);
    expect(r).toMatchObject({ Location: '', 'C C Holder Name': '', 'Credit Card Number': '', Description: '', Status: 'weird', 'Approved on': '' });
    const [a] = exportRows([{ status: 'approved', cents: 100, date: '2026-11-05', recurring: true, approval: { at: '2026-11-06T10:00:00Z', byName: 'A' }, noReceipt: { label: 'Auto-pay', detail: 'Monthly' } } as never], []);
    expect(a).toMatchObject({ Recurring: 'Yes', 'Approved on': '2026-11-06', 'No receipt reason': 'Auto-pay: Monthly' });
    const [b] = exportRows([{ status: 'approved', cents: 100, date: '2026-11-05', noReceipt: { label: 'Auto-pay' } } as never], []);
    expect(b!['No receipt reason']).toBe('Auto-pay');
    const [c] = exportRows([{ status: 'approved', cents: 100, date: '2026-11-05', noReceipt: {} } as never], []);
    expect(c!['No receipt reason']).toBe('');
  });
});
