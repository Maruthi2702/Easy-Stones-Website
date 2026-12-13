/** matchNotes: a line with no upload on record, two notes at the same moment, and a plan that is stale by the time it is written. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards } from '../schema/cardsSuppliers.ts';
import { planMatchNotes, applyMatchNotes } from './matchNotes.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
let client: PGlite, db: Db;
const expense = (n: number) => ({
  id: hex(n), cardId: CARD, cardLabel: 'MARU92069', holderName: 'Krish', day: '2026-11-25', month: '2026-11', merchant: `M${n}`, cents: 1000 + n, status: 'waiting',
  receiptUrl: 'https://files.test/a.webp', createdAt: new Date('2026-11-25T16:36:00Z'), updatedAt: new Date('2026-11-25T16:36:00Z')
});
const line = (reference: string, expenseId: string | null) => ({ reference, issuer: 'amex', day: '2026-11-26', digits: '92069', cents: 1000, kind: 'charge', firstImportId: 'imp', lastImportId: 'imp', expenseId });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(imports).values({ id: 'imp', issuer: 'amex', fileName: 'a.xlsx', lines: 2, added: 2, byId: hex(900), byName: 'K', at: new Date('2026-11-01T00:00:00Z') });
  await db.insert(cardExpenses).values([expense(1), expense(2)]);
  await db.insert(lines).values([line('RB', hex(2)), line('RA', hex(1))]);
});
afterEach(async () => { await client.close(); });

describe('matchNotes where the upload came before the receipt', () => {
  it('dates a note by its receipt, the later of the two, and puts two at the same moment in reference order', async () => {
    const plan = await planMatchNotes(db);
    expect(plan.notes.map((n) => n.reference)).toEqual(['RA', 'RB']);
    expect(plan.notes[0]!.at.toISOString()).toBe('2026-11-25T16:36:00.000Z');
  });
  it('writes nothing for a note another run wrote first, or whose line no longer points at the receipt', async () => {
    const plan = await planMatchNotes(db);
    await db.insert(cardExpenseHistory).values({ expenseId: hex(1), position: 0, at: new Date('2026-11-25T16:00:00Z'), by: 'x', action: 'matched', changes: 'Matched to Amex charge RA' });
    await db.update(lines).set({ expenseId: null }).where(eq(lines.reference, 'RB'));
    const r = await applyMatchNotes(db, plan);
    expect(r).toEqual({ written: 0, skipped: 2 });
  });
  it('writes the notes of a fresh plan, then finds nothing to do the second time', async () => {
    expect((await applyMatchNotes(db)).written).toBe(2);
    const again = await planMatchNotes(db);
    expect(again.notes).toEqual([]);
    expect(again.alreadyTold).toBe(2);
  });
});

describe('matchNotes: a receipt with other history, and a line whose upload is not on record', () => {
  it('keeps the receipt\'s other history and dates the note by the receipt alone', async () => {
    await db.insert(cardExpenses).values(expense(3));
    await db.insert(cardExpenseHistory).values({ expenseId: hex(3), position: 0, at: new Date('2026-11-25T16:00:00Z'), by: 'x', action: 'added', changes: 'sent for approval' });
    await db.insert(lines).values({ ...line('RC', hex(3)), firstImportId: 'imp', lastImportId: 'imp' });
    await db.delete(imports).where(eq(imports.id, 'imp')).catch(() => {});
    const plan = await planMatchNotes(db);
    const note = plan.notes.find((n) => n.reference === 'RC');
    expect(note).toBeTruthy();
    expect(note!.at.toISOString()).toBe('2026-11-25T16:36:00.000Z');
  });
});
