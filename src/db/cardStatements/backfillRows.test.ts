import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards } from '../schema/cardsSuppliers.ts';
import { BACKFILL_NOTE } from './removeBefore.ts';
import { summariseBackfill, isUntouched, listBackfillRows, type BackfillRow } from './backfillRows.ts';

const row = (o: Partial<BackfillRow>): BackfillRow => ({
  id: 'x', holderName: 'Vishnu', cardLabel: 'VISH92465', location: 'Seattle', day: '2026-10-31', merchant: 'Burger King', cents: 5863,
  status: 'approved', category: '', historyLines: 1, lineReference: 'R1', ...o
});

describe('backfill rows report', () => {
  it('calls a row untouched only while it is Approved, one history line and uncategorised', () => {
    expect(isUntouched(row({}))).toBe(true);
    expect(isUntouched(row({ category: 'Meals' }))).toBe(false);
    expect(isUntouched(row({ historyLines: 2 }))).toBe(false);
    expect(isUntouched(row({ status: 'waiting' }))).toBe(false);
  });

  it('totals by cardholder (most money first) and by month, and splits untouched from touched', () => {
    const r = summariseBackfill([
      row({ id: 'a', cents: 1000 }),
      row({ id: 'b', cents: 2500, day: '2026-10-26' }),
      row({ id: 'c', holderName: 'Maria', location: 'Kent', cents: 9000, day: '2026-11-02', category: 'Fuel', historyLines: 3 }),
      row({ id: 'd', holderName: 'Zed', cents: 9000, day: '2026-11-03' })
    ]);
    expect(r.cents).toBe(21500);
    expect(r.noCategory).toBe(3);
    expect(r.untouched.map(x => x.id)).toEqual(['a', 'b', 'd']);
    expect(r.touched.map(x => x.id)).toEqual(['c']);
    expect(r.byHolder.map(g => g.holder)).toEqual(['Maria', 'Zed', 'Vishnu']);
    expect(r.byHolder[2]).toMatchObject({ rows: 2, cents: 3500, firstDay: '2026-10-26', lastDay: '2026-10-31' });
    expect(r.byMonth).toEqual([{ month: '2026-10', rows: 2, cents: 3500 }, { month: '2026-11', rows: 2, cents: 18000 }]);
  });

  it('is empty for no rows', () => {
    const r = summariseBackfill([]);
    expect(r).toMatchObject({ cents: 0, noCategory: 0, rows: [], byHolder: [], byMonth: [] });
  });
});

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
let client: PGlite, db: Db;

describe('listing backfill rows from the database', () => {
  beforeEach(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    await db.insert(companyCards).values([{ id: CARD, label: 'VISH92465', issuer: 'amex', lastDigits: '92465' }]);
    const exp = (n: number, day: string, over: Record<string, unknown> = {}) => ({
      id: hex(n), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day, month: day.slice(0, 7), merchant: `M${n}`, cents: 1000 * n, status: 'approved', ...over
    });
    await db.insert(cardExpenses).values([
      exp(1, '2026-10-31'),                                                   // untouched backfill row
      exp(2, '2026-10-20'),                                                   // backfill row outside the asked days
      exp(3, '2026-10-30', { status: 'waiting' }),                            // reopened since → touched
      exp(4, '2026-10-30', { receiptUrl: 'https://files.test/a.jpg' }),       // has a file → not a placeholder
      exp(5, '2026-10-30', { voidedAt: new Date() }),                         // voided
      exp(6, '2026-10-30', { status: 'missing' }),                            // an ordinary Missing row
      exp(7, '2026-10-31', { lostReason: 'Lost it' })                         // lost-receipt reason
    ]);
    const note = (n: number, changes: string, position = 0) => ({ expenseId: hex(n), position, at: new Date(), by: 'Amex backfill', action: 'added', changes });
    await db.insert(cardExpenseHistory).values([
      ...[1, 2, 3, 4, 5, 7].map(n => note(n, `${BACKFILL_NOTE} (Amex charge R${n})`)),
      note(3, 'edited', 1), note(6, 'Missing receipt: Amex charge R6')
    ]);
    await db.insert(imports).values([{ id: 'imp', issuer: 'amex', fileName: 'a.xlsx', lines: 1, added: 1, byId: hex(900), byName: 'Ann' }]);
    await db.insert(lines).values([{ reference: 'R1', issuer: 'amex', day: '2026-10-31', digits: '92465', cents: 1000, kind: 'charge', firstImportId: 'imp', lastImportId: 'imp', expenseId: hex(1) }]);
  });
  afterEach(async () => { await client.close(); });

  it('finds only unvoided backfill rows with no receipt, with their statement line and totals', async () => {
    const r = await listBackfillRows(db);
    expect(r.rows.map(x => x.id)).toEqual([hex(2), hex(3), hex(1)]);
    expect(r.rows.find(x => x.id === hex(1))).toMatchObject({ holderName: 'Vishnu', lineReference: 'R1', status: 'approved', category: '', historyLines: 1 });
    expect(r.rows.find(x => x.id === hex(2))?.lineReference).toBe('');
    expect(r.untouched.map(x => x.id)).toEqual([hex(2), hex(1)]);
    expect(r.touched.map(x => x.id)).toEqual([hex(3)]);
    expect(r.cents).toBe(6000);
  });

  it('narrows to the asked days, either end optional', async () => {
    expect((await listBackfillRows(db, { from: '2026-10-26', to: '2026-10-31' })).rows.map(x => x.id)).toEqual([hex(3), hex(1)]);
    expect((await listBackfillRows(db, { to: '2026-10-25' })).rows.map(x => x.id)).toEqual([hex(2)]);
    expect((await listBackfillRows(db, { from: '2026-11-01' })).rows).toEqual([]);
  });
});
