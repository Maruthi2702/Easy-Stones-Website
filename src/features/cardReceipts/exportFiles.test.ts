// @vitest-environment jsdom
// The Expenses Excel and PDF as accounting receives them: the workbook's columns and money format, private receipt links made
// absolute, voided receipts left out, and the PDF download's mechanics (name, one click, the object URL freed).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSXReal from 'xlsx';

const written = vi.hoisted(() => ({ wb: null as unknown, file: '' }));
vi.mock('xlsx', async (orig) => {
  const actual = await orig<typeof import('xlsx')>();
  return { ...actual, writeFile: (wb: unknown, file: string) => { written.wb = wb; written.file = file; } };
});
const pdf = vi.hoisted(() => vi.fn(async () => new Uint8Array([37, 80, 68, 70])));
vi.mock('../../utils/cardReceiptsPdf', () => ({ buildCardReceiptsPdf: pdf }));
const { writeExcel, writePdf } = await import('./exportFiles');

const categories = [{ name: 'fuel', label: 'Fuel', active: true, fields: {}, subcategories: [] }];
const e = (over = {}) => ({
  id: 'e1', holderName: 'Maria Lopez', cardLabel: 'MARI92069', location: 'Seattle', issuer: 'amex', date: '2026-11-03', merchant: 'Shell', cents: 4420,
  category: 'fuel', subcategory: '', customerName: '', attendees: [], purpose: '', note: '', recurring: false, receiptUrl: '', moreReceipts: [], lostReason: '',
  status: 'approved', approval: null, voided: null, ...over
}) as never;
const sheet = () => (written.wb as XLSXReal.WorkBook).Sheets['Card receipts']!;
const rows = () => XLSXReal.utils.sheet_to_json<Record<string, unknown>>(sheet());

beforeEach(() => { written.wb = null; written.file = ''; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('writeExcel', () => {
  it('writes one sheet named Card receipts to the file asked for', async () => {
    await writeExcel([e()], categories, 'receipts-2026-11.xlsx');
    expect(written.file).toBe('receipts-2026-11.xlsx');
    expect((written.wb as XLSXReal.WorkBook).SheetNames).toEqual(['Card receipts']);
  });

  it('starts with the six columns of the card log accounting keeps, in order', async () => {
    await writeExcel([e()], categories, 'f.xlsx');
    const header = Object.keys(rows()[0]!);
    expect(header.slice(0, 6)).toEqual(['Transaction Date', 'Location', 'C C Holder Name', 'Credit Card Number', 'Description', 'Spent Amount']);
    expect(rows()[0]).toMatchObject({ 'Transaction Date': '11-03-2026', Location: 'SEATTLE', 'C C Holder Name': 'MARIA LOPEZ', Description: 'SHELL', Category: 'Fuel', Bank: 'Amex' });
  });

  it('keeps Spent Amount a number, shown as money with two decimals and a minus for refunds', async () => {
    await writeExcel([e({ cents: 4420 }), e({ id: 'e2', cents: -2000000 })], categories, 'f.xlsx');
    const ws = sheet();
    const col = Object.keys(rows()[0]!).indexOf('Spent Amount');
    const cell = (r: number) => ws[XLSXReal.utils.encode_cell({ r, c: col })]!;
    expect(cell(1).v).toBe(44.2);
    expect(cell(1).t).toBe('n');
    expect(cell(1).z).toBe('$#,##0.00;-$#,##0.00');
    expect(cell(2).v).toBe(-20000);
    expect(cell(2).z).toBe('$#,##0.00;-$#,##0.00');
  });

  it('leaves voided receipts out of the file', async () => {
    await writeExcel([e(), e({ id: 'e2', merchant: 'Gone', voided: { at: '2026-11-04', by: 'u', byName: 'A', reason: 'dup' } })], categories, 'f.xlsx');
    expect(rows().map((r) => r.Description)).toEqual(['SHELL']);
  });

  it('a private receipt link becomes this site\'s full address; a public one stays as it is', async () => {
    await writeExcel([e({ receiptUrl: '/api/card-receipts/files/a.jpg', moreReceipts: ['/api/card-receipts/files/b.jpg', 'https://cdn.example/c.jpg'] })], categories, 'f.xlsx');
    const r = rows()[0]!;
    expect(r['Receipt link']).toBe(`${window.location.origin}/api/card-receipts/files/a.jpg`);
    expect(r['More receipt links']).toBe(`${window.location.origin}/api/card-receipts/files/b.jpg\nhttps://cdn.example/c.jpg`);
    expect(r.Receipt).toBe('Yes');
  });

  it('says why a charge has no file: a lost receipt, or no receipt needed', async () => {
    await writeExcel([e({ lostReason: 'Left it at the pump' }), e({ id: 'e3', noReceipt: { reason: 'auto', label: 'Auto-pay', detail: '', byName: 'Accounting' } })], categories, 'f.xlsx');
    const out = rows();
    expect(out[0]!.Receipt).toBe('Lost: Left it at the pump');
    expect(out[1]).toMatchObject({ Receipt: 'Not needed', 'No receipt reason': 'Auto-pay', 'Marked no receipt by': 'Accounting' });
  });

  it('an empty list is still a valid workbook', async () => {
    await writeExcel([], categories, 'f.xlsx');
    expect((written.wb as XLSXReal.WorkBook).SheetNames).toEqual(['Card receipts']);
  });
});

describe('writePdf', () => {
  const stub = () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicks: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ href: this.href, download: this.download }); });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
    return { created, revoked, clicks };
  };

  it('builds the PDF from the list, scope and a generated line, then downloads it under the file name', async () => {
    const { created, clicks } = stub();
    await writePdf([e()], categories, 'November 2026 · Amex', 'receipts.pdf');
    const args = (pdf.mock.calls.at(-1) as unknown as [{ list: unknown[]; scope: string; generated: string; logo: unknown }])[0];
    expect(args.list).toHaveLength(1);
    expect(args.scope).toBe('November 2026 · Amex');
    expect(args.generated).toMatch(/^Generated /);
    expect(args.logo).toBeNull();
    expect(created).toHaveBeenCalledTimes(1);
    expect(clicks).toEqual([{ href: 'blob:pdf', download: 'receipts.pdf' }]);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('frees the object URL a second later, not before the download starts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { revoked } = stub();
    await writePdf([e()], categories, 's', 'r.pdf');
    expect(revoked).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revoked).toHaveBeenCalledWith('blob:pdf');
  });

  it('puts the logo in when it loads, and still makes the PDF when it doesn\'t', async () => {
    stub();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer })));
    await writePdf([e()], categories, 's', 'r.pdf');
    expect((pdf.mock.calls.at(-1) as unknown as [{ logo: Uint8Array }])[0].logo).toEqual(new Uint8Array([1, 2, 3]));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await writePdf([e()], categories, 's', 'r.pdf');
    expect((pdf.mock.calls.at(-1) as unknown as [{ logo: unknown }])[0].logo).toBeNull();
  });
});
