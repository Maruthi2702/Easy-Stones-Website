import { describe, it, expect } from 'vitest';
import { MAX_SCAN_DATA_CHARS, canReadFromPhone, cleanScan, fillFromScan, scanDataOf, scanIsEmpty, scanLine, scanSchema, scanPrompt, type ReceiptScan } from './receiptScan.ts';

const categories = [
  { name: 'customer_lunch', label: 'Customer Lunch' },
  { name: 'fuel', label: 'Fuel' },
  { name: 'old_one', label: 'Old one', active: false }
];
const today = '2026-11-20';
const blankForm = { date: today, merchant: '', total: '', subtotal: '', fees: '', tax: '', tip: '', category: '' };
const read = (over: Partial<ReceiptScan> = {}): ReceiptScan => ({
  isReceipt: true, date: '2026-11-18', merchant: 'Chevron', totalCents: 6497, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel', ...over
});

describe('scanSchema / scanPrompt', () => {
  it('offers only shown categories, plus blank', () => {
    const schema = scanSchema(categories);
    expect(schema.properties.category.enum).toEqual(['customer_lunch', 'fuel', '']);
    expect(schema.required).toContain('total');
    expect(schema.additionalProperties).toBe(false);
  });
  it('lists the shown categories and today in the prompt', () => {
    const p = scanPrompt(categories, today);
    expect(p).toContain('- fuel: Fuel');
    expect(p).not.toContain('old_one');
    expect(p).toContain('Today is 2026-11-20');
  });
});

describe('reading several files as one payment (2026-11-30)', () => {
  it('asks about one payment only when there is more than one file', () => {
    expect(scanSchema(categories).properties).not.toHaveProperty('onePayment');
    expect(scanSchema(categories).required).not.toContain('onePayment');
    const several = scanSchema(categories, { files: 3 });
    expect(several.properties).toHaveProperty('onePayment');
    expect(several.required).toContain('onePayment');
    expect(several.additionalProperties).toBe(false);
  });
  it('tells the reader the files are one payment and not to add page totals up', () => {
    expect(scanPrompt(categories, today)).not.toContain('ONE payment');
    const p = scanPrompt(categories, today, { files: 2 });
    expect(p).toContain('Read these 2 files together');
    expect(p).toContain('ONE payment');
    expect(p).toContain('grand total');
    expect(p).toContain('Do not add up');
    expect(p).toContain('onePayment = false');
    expect(p).toContain('- fuel: Fuel');
  });
  it('reads onePayment as true unless the reader said false', () => {
    expect(cleanScan({ onePayment: false }, { categories, today }).onePayment).toBe(false);
    expect(cleanScan({ onePayment: true }, { categories, today }).onePayment).toBe(true);
    expect(cleanScan({}, { categories, today }).onePayment).toBe(true);
  });
  it('lets a reading replace what an earlier reading filled in, never what was typed', () => {
    const afterPage1 = { ...blankForm, merchant: 'Concentra', total: '100.00', date: '2026-11-12', category: 'fuel' };
    const all = read({ merchant: 'Concentra Addison', date: '2026-11-12', totalCents: 30700, category: 'fuel' });
    // Without `replaceable` a filled total stays (as it always has).
    expect(fillFromScan(afterPage1, all, { startDate: today })).toMatchObject({ values: { total: '100.00' }, filled: [] });
    // The reader's own total and merchant give way; a field nobody lists (typed) does not.
    const out = fillFromScan(afterPage1, all, { startDate: today, replaceable: ['total', 'date', 'category'] });
    expect(out.values).toMatchObject({ total: '307.00', merchant: 'Concentra' });
    expect(out.filled).toEqual(['total']);
  });
  it('gives a category the reading chose its default sub-category, and leaves a typed category alone', () => {
    const form = { ...blankForm, subcategory: '' };
    const defaultSub = (c: string) => (c === 'fuel' ? 'car_gas' : '');
    const out = fillFromScan(form, read({ category: 'fuel' }), { startDate: today, defaultSub });
    expect(out.values.subcategory).toBe('car_gas');
    expect(out.filled).toContain('category');
    expect(out.filled).not.toContain('subcategory');
    const typed = fillFromScan({ ...form, category: 'fuel', subcategory: 'truck_gas' }, read({ category: 'fuel' }), { startDate: today, defaultSub });
    expect(typed.values.subcategory).toBe('truck_gas');
  });
  it('does not call an unchanged value a fill', () => {
    const same = { ...blankForm, total: '307.00', date: '2026-11-18', merchant: 'Chevron', category: 'fuel' };
    expect(fillFromScan(same, read({ totalCents: 30700 }), { startDate: today, replaceable: ['total', 'merchant'] }).filled).toEqual([]);
  });
  it('words the line for several files', () => {
    expect(scanLine(['total'], 3)).toBe('Read all 3 files together: filled in the total. Check it.');
    expect(scanLine(['date', 'total'], 2)).toBe('Read all 2 files together: filled in the date and total. Check them.');
    expect(scanLine([], 2)).toBe('Read all 2 files together. Nothing to change.');
    expect(scanLine([], 1)).toBe('');
    expect(scanLine(['total'], 1)).toBe('Filled in the total from the receipt. Check it.');
  });
});

describe('cleanScan', () => {
  it('turns a good answer into cents', () => {
    const s = cleanScan({ isReceipt: true, date: '2026-11-18', merchant: '  Jinya   Ramen ', total: '98.17', subtotal: '80.00', fees: '', tax: '8.17', tip: '10.00', category: 'customer_lunch' }, { categories, today });
    expect(s).toEqual({ isReceipt: true, onePayment: true, date: '2026-11-18', merchant: 'Jinya Ramen', totalCents: 9817, subtotalCents: 8000, feesCents: null, taxCents: 817, tipCents: 1000, category: 'customer_lunch' });
  });
  it('blanks a date that is not real, in the future, or far back', () => {
    for (const date of ['2026-02-30', '11/18/2026', '2026-11-21', '2025-01-01', '']) {
      expect(cleanScan({ date }, { categories, today }).date).toBe('');
    }
    expect(cleanScan({ date: today }, { categories, today }).date).toBe(today);
  });
  it('blanks amounts that are not money, zero or negative', () => {
    const s = cleanScan({ total: 'about 40', subtotal: '0.00', tax: '-3.00', tip: '$1,250.50' }, { categories, today });
    expect([s.totalCents, s.subtotalCents, s.taxCents, s.tipCents]).toEqual([null, null, null, 125050]);
  });
  it('reads fees (delivery charge + service fee) and fills them into an empty field', () => {
    const s = cleanScan({ total: '75.66', subtotal: '61.75', fees: '9.17', tax: '4.74', tip: '' }, { categories, today });
    expect([s.subtotalCents, s.feesCents, s.taxCents, s.tipCents]).toEqual([6175, 917, 474, null]);
    const { values, filled } = fillFromScan(blankForm, read({ totalCents: 7566, subtotalCents: 6175, feesCents: 917, taxCents: 474 }), { startDate: today });
    expect(values).toMatchObject({ total: '75.66', subtotal: '61.75', fees: '9.17', tax: '4.74' });
    expect(filled).toContain('fees');
  });
  it('drops a category that is hidden or unknown', () => {
    expect(cleanScan({ category: 'old_one' }, { categories, today }).category).toBe('');
    expect(cleanScan({ category: 'travel' }, { categories, today }).category).toBe('');
  });
  it('survives garbage', () => {
    expect(scanIsEmpty(cleanScan(null, { categories, today }))).toBe(true);
    expect(cleanScan('nope', { categories, today }).isReceipt).toBe(true);
    expect(cleanScan({ isReceipt: false }, { categories, today }).isReceipt).toBe(false);
  });
});

describe('fillFromScan', () => {
  it('fills a new form, replacing the untouched starting date', () => {
    const { values, filled } = fillFromScan(blankForm, read(), { startDate: today });
    expect(values).toMatchObject({ date: '2026-11-18', merchant: 'Chevron', total: '64.97', category: 'fuel', tip: '' });
    expect(filled).toEqual(['date', 'merchant', 'total', 'category']);
  });
  it('never overwrites what the person typed', () => {
    const typed = { ...blankForm, date: '2026-11-15', merchant: 'Chevron Kent', total: '70.00', category: 'customer_lunch' };
    const { values, filled } = fillFromScan(typed, read({ tipCents: 500 }), { startDate: today });
    expect(values).toMatchObject({ date: '2026-11-15', merchant: 'Chevron Kent', total: '70.00', category: 'customer_lunch', tip: '5.00' });
    expect(filled).toEqual(['tip']);
  });
  it('keeps today when the receipt is from today', () => {
    const { filled } = fillFromScan(blankForm, read({ date: today }), { startDate: today });
    expect(filled).not.toContain('date');
  });
  it('fills nothing from an empty reading', () => {
    const empty = cleanScan({}, { categories, today });
    expect(fillFromScan(blankForm, empty, { startDate: today }).filled).toEqual([]);
  });
});

describe('scanLine', () => {
  it('names what was filled', () => {
    expect(scanLine([])).toBe('');
    expect(scanLine(['total'])).toBe('Filled in the total from the receipt. Check it.');
    expect(scanLine(['date', 'merchant', 'total'])).toBe('Filled in the date, merchant and total from the receipt. Check them.');
  });
});

describe('scanDataOf / canReadFromPhone (read while it uploads, 2026-12-21)', () => {
  it('takes a photo or PDF data URL and answers its type and base64', () => {
    expect(scanDataOf('data:image/jpeg;base64,YWJj')).toEqual({ mediaType: 'image/jpeg', base64: 'YWJj' });
    expect(scanDataOf('data:image/png;base64,YQ==')).toEqual({ mediaType: 'image/png', base64: 'YQ==' });
    expect(scanDataOf('data:image/webp;base64,YWI=')?.mediaType).toBe('image/webp');
    expect(scanDataOf('data:image/gif;base64,YWJj')?.mediaType).toBe('image/gif');
    expect(scanDataOf('data:application/pdf;base64,JVBERi0=')?.mediaType).toBe('application/pdf');
    expect(canReadFromPhone('data:image/jpeg;base64,YWJj')).toBe(true);
  });

  it('refuses anything else: other kinds, no base64, stray characters, too big, not text', () => {
    for (const bad of ['', 'https://files/r.jpg', 'data:image/heic;base64,YWJj', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,YWJj',
      'data:image/jpeg,raw', 'data:image/jpeg;base64,', 'data:image/jpeg;base64,YW Jj', 'data:image/jpeg;base64,YWJj===', 'data:image/jpeg;base64,YWJj\nx',
      `data:image/jpeg;base64,${'A'.repeat(MAX_SCAN_DATA_CHARS)}`]) {
      expect(scanDataOf(bad), bad.slice(0, 40)).toBeNull();
      expect(canReadFromPhone(bad)).toBe(false);
    }
    for (const notText of [null, undefined, 42, {}, ['data:image/jpeg;base64,YWJj']]) expect(scanDataOf(notText)).toBeNull();
  });

  it('keeps a photo the phone has shrunk well inside one Lambda request (6 MB)', () => {
    expect(MAX_SCAN_DATA_CHARS).toBeLessThan(6 * 1024 * 1024 - 100_000);
  });
});
