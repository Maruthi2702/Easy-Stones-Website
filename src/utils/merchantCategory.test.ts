import { describe, it, expect } from 'vitest';
import { merchantKey, usualCategories, suggestCategory, USUAL_MERCHANT_CAP } from './merchantCategory.ts';

describe('merchantKey', () => {
  it('reads one merchant however it was typed', () => {
    expect(merchantKey('SHELL #1234')).toBe('shell');
    expect(merchantKey('  Shell  ')).toBe('shell');
    expect(merchantKey('Shell, Inc.')).toBe('shell inc');
    expect(merchantKey('Shell 57444212')).toBe('shell');
  });
  it('keeps a short number that is part of the name', () => { expect(merchantKey('7-Eleven')).toBe('7 eleven'); });
  it('gives nothing to match on for a blank, a symbol or one letter', () => {
    for (const v of ['', '   ', '###', 'A', null, undefined]) expect(merchantKey(v)).toBe('');
  });
});

describe('usualCategories', () => {
  const row = (merchant: string, category: string, day: string, subcategory = '') => ({ merchant, category, day, subcategory });
  it('takes the category used most for a merchant', () => {
    const got = usualCategories([row('Shell', 'fuel', '2026-11-01'), row('SHELL #12', 'fuel', '2026-11-05'), row('Shell', 'meals', '2026-11-20')]);
    expect(got).toEqual([{ key: 'shell', category: 'fuel', subcategory: '', count: 3 }]);
  });
  it('breaks a tie with the newest use, and takes that category\'s newest sub-category', () => {
    const got = usualCategories([row('Home Depot', 'supplies', '2026-10-01', 'tools'), row('Home Depot', 'materials', '2026-11-01', 'paint'), row('Home Depot', 'materials', '2026-09-01', 'nails')]);
    expect(got[0]).toMatchObject({ key: 'home depot', category: 'materials', subcategory: 'paint', count: 3 });
    const tie = usualCategories([row('Costco', 'a', '2026-10-01'), row('Costco', 'b', '2026-11-01')]);
    expect(tie[0]!.category).toBe('b');
  });
  it('skips rows with no merchant or no category and lists the most used merchants first', () => {
    const got = usualCategories([row('', 'fuel', '2026-11-01'), row('Shell', '', '2026-11-01'), row('Chevron', 'fuel', '2026-11-01'), row('Arco', 'fuel', '2026-11-01'), row('Arco', 'fuel', '2026-11-02')]);
    expect(got.map((g) => g.key)).toEqual(['arco', 'chevron']);
  });
  it('is empty with no rows and never longer than the cap', () => {
    expect(usualCategories([])).toEqual([]);
    const many = Array.from({ length: USUAL_MERCHANT_CAP + 20 }, (_, i) => row(`Shop ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26) % 26)}${String.fromCharCode(97 + Math.floor(i / 676))}`, 'x', '2026-11-01'));
    expect(usualCategories(many).length).toBe(USUAL_MERCHANT_CAP);
  });
});

describe('suggestCategory', () => {
  const usual = [{ key: 'shell', category: 'fuel', subcategory: 'gas', count: 4 }];
  const cats = [{ name: 'fuel', active: true, subcategories: [{ name: 'gas', active: true }] }];
  it('suggests the usual category and its sub-category for a typed merchant', () => {
    expect(suggestCategory(usual, 'SHELL #9', cats)).toEqual({ category: 'fuel', subcategory: 'gas' });
  });
  it('suggests nothing for an unknown or blank merchant', () => {
    expect(suggestCategory(usual, 'Chevron', cats)).toBeNull();
    expect(suggestCategory(usual, '', cats)).toBeNull();
  });
  it('never suggests a category that is gone or hidden', () => {
    expect(suggestCategory(usual, 'Shell', [])).toBeNull();
    expect(suggestCategory(usual, 'Shell', [{ name: 'fuel', active: false }])).toBeNull();
  });
  it('drops a sub-category that is hidden or gone but keeps the category', () => {
    expect(suggestCategory(usual, 'Shell', [{ name: 'fuel', active: true, subcategories: [{ name: 'gas', active: false }] }])).toEqual({ category: 'fuel', subcategory: '' });
    expect(suggestCategory(usual, 'Shell', [{ name: 'fuel', active: true }])).toEqual({ category: 'fuel', subcategory: '' });
  });
});
