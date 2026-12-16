// The last corners of receiptFile.ts and statementStage.ts: files with no name, odd dates, names that are blank.
import { describe, it, expect } from 'vitest';
import { receiptFileProblem, duplicatePhotoLine, MAX_RECEIPT_PDF_BYTES, MAX_RECEIPT_PHOTO_BYTES } from './receiptFile.ts';
import { lineStage, pacificDay, shortDay, daysBetween, type StageExpense } from './statementStage.ts';

describe('receiptFileProblem: files with no name', () => {
  it('names the file when it has one and says "This file" when it does not', () => {
    expect(receiptFileProblem({ name: '', type: 'text/plain', size: 5 })).toMatch(/^This file isn’t a photo or a PDF/);
    expect(receiptFileProblem({ name: 'notes.', type: 'text/plain', size: 5 })).toMatch(/^notes\. isn’t a photo/);
    expect(receiptFileProblem({ name: 'x.docx', type: '', size: 5 })).toMatch(/is a DOCX file/);
    expect(receiptFileProblem({ name: '', type: 'application/pdf', size: MAX_RECEIPT_PDF_BYTES + 1 })).toMatch(/^This file is over 20 MB/);
    expect(receiptFileProblem({ name: '', type: 'image/png', size: MAX_RECEIPT_PHOTO_BYTES + 1 })).toMatch(/^This file is over 25 MB/);
    expect(receiptFileProblem({ name: '', type: 'image/png', size: 0 })).toMatch(/^This file is empty/);
    expect(receiptFileProblem({ name: 'a.png', type: 'image/png', size: 0 })).toMatch(/^a\.png is empty/);
    expect(receiptFileProblem({ name: 'a.pdf', type: '', size: 10 })).toBe('');
  });
});

describe('duplicatePhotoLine: odd details', () => {
  const base = { seen: true as const, own: false, holderName: '', merchant: '', date: 'Oct 3', cents: 100, status: 'weird' };
  it('copes with no holder, no merchant, a day that is not a day and an unknown status', () => {
    expect(duplicatePhotoLine(base)).toBe('This photo is already on another person’s receipt ($1.00, Oct 3, weird). Check it’s not the same receipt twice.');
    expect(duplicatePhotoLine({ ...base, own: true, date: '', status: 'approved', merchant: 'Shell' })).toMatch(/your receipt \(Shell, \$1\.00, approved\)/);
    expect(duplicatePhotoLine({ ...base, holderName: 'Ann Count', date: '2026-10-03', status: 'waiting' })).toMatch(/Ann’s receipt \(\$1\.00, 10-03-2026, waiting for approval\)/);
  });
});

describe('statementStage: blanks and unusual receipts', () => {
  const exp = (over: Partial<StageExpense> = {}): StageExpense => ({
    day: '2026-11-21', status: 'waiting', cents: 5000, holderRole: 'sales_rep', holderName: 'Maruthi Ponugupati',
    approval: null, secondApproval: null, ask: null, sentBackAt: null, statementKind: '', ...over
  });
  it('reads days that are bad, short or missing', () => {
    expect(pacificDay('not a day')).toBe('');
    expect(pacificDay(new Date('nope'))).toBe('');
    expect(shortDay('11-21')).toBe('');
    expect(daysBetween('bad', '2026-11-21')).toBe(0);
    expect(daysBetween('2026-11-21', 'bad')).toBe(0);
  });
  it('says a receipt is uploaded when it is not matched yet or not in a state it knows', () => {
    expect(lineStage('matched', { date: '2026-11-21' }, null, '2026-11-25').label).toBe('Receipt uploaded');
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ status: 'missing' }), '2026-11-25')).toMatchObject({ label: 'Receipt uploaded', detail: 'Receipt of 11-21' });
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ status: 'missing', day: '' }), '2026-11-25').detail).toBe('');
  });
  it('names a draft with a blank name, an unnamed question, and the second approver', () => {
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ status: 'draft', holderName: '' }), '2026-11-25').detail).toBe(' is finishing it');
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ ask: { toName: '', answeredAt: null } }), '2026-11-25').label).toBe('Asked a manager');
    const big = exp({ cents: 20000, approval: { byName: '', at: new Date('2026-11-22') } });
    expect(lineStage('matched', { date: '2026-11-21' }, big, '2026-11-25')).toMatchObject({ label: 'Waiting for Manager or Admin', detail: 'Accounting ✓' });
    expect(lineStage('matched', { date: '2026-11-21' }, { ...big, approval: { byName: 'Ann', at: new Date('2026-11-22') } }, '2026-11-25').detail).toBe('Accounting ✓ Ann');
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ cents: 20000, secondApproval: { byName: 'Dee', at: new Date('2026-11-22') } }), '2026-11-25').detail).toBe('Manager or Admin ✓ Dee');
    expect(lineStage('matched', { date: '2026-11-21' }, exp({ statementKind: 'fee' }), '2026-11-25').detail).toBe('');
  });
});
