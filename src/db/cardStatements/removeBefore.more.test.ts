/** removeBefore: the rows the main test doesn't reach — voided and receipt-holding backfills, a kept line that points at an old row, no history at all, and a shared line written the other way round. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards } from '../schema/cardsSuppliers.ts';
import { planRemoveBefore, applyRemoveBefore, BACKFILL_NOTE } from './removeBefore.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const AMEX = hex(10);
let client: PGlite, db: Db;
const upload = (id: string, fileName: string) => ({ id, issuer: 'amex', fileName, lines: 1, added: 1, byId: hex(900), byName: 'Ann' });
const line = (reference: string, day: string, first: string, last: string, expenseId: string | null = null) => ({ reference, issuer: 'amex', day, digits: '92069', cents: 1000, kind: 'charge', firstImportId: first, lastImportId: last, expenseId });
const expense = (n: number, day: string, over: Record<string, unknown> = {}) => ({ id: hex(n), cardId: AMEX, cardLabel: 'MARU92069', holderName: 'K', day, month: day.slice(0, 7), merchant: `M${n}`, cents: 1000, status: 'approved', ...over });
const note = (n: number, changes: string, position = 0) => ({ expenseId: hex(n), position, at: new Date(), by: 'Amex backfill', action: 'added', changes });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: AMEX, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(imports).values([upload('imp-a', 'file-a.xlsx'), upload('imp-b', 'file-b.xlsx')]);
  await db.insert(cardExpenses).values([
    expense(1, '2026-10-10', { voidedAt: new Date() }),                         // voided backfill: not a backfill any more
    expense(2, '2026-10-10', { receiptUrl: 'https://files.test/r.webp' }),      // a real receipt before the day
    expense(3, '2026-10-10'),                                                   // a backfill pointed at by a line that stays
    expense(4, '2026-10-28', { status: 'missing' }),                            // a placeholder only the removed file's line answers
    expense(5, '2026-10-28', { status: 'missing' }),                            // a placeholder with a real history (2 lines) → left alone
    expense(6, '2026-10-28'),                                                   // no history at all
    expense(7, '2026-10-28')                                                    // a backfill after the day a remaining line answers → stays
  ]);
  await db.insert(cardExpenseHistory).values([
    note(1, BACKFILL_NOTE), note(2, BACKFILL_NOTE), note(3, `${BACKFILL_NOTE} (R3)`),
    note(4, 'Missing receipt: Amex charge R4'), note(5, 'Missing receipt: Amex charge R5'), note(5, 'Edited', 1),
    note(7, `${BACKFILL_NOTE} (R7)`)
  ]);
  await db.insert(lines).values([
    line('k3', '2026-10-30', 'imp-b', 'imp-b', hex(3)),
    line('g4', '2026-10-28', 'imp-a', 'imp-a', hex(4)),
    line('g5', '2026-10-28', 'imp-a', 'imp-a', hex(5)),
    line('k7', '2026-10-29', 'imp-b', 'imp-b', hex(7)),
    line('s1', '2026-10-29', 'imp-b', 'imp-a'),                                 // shared, written the other way round
    line('s2', '2026-10-29', 'imp-a', 'imp-b')
  ]);
});
afterEach(async () => { await client.close(); });

describe('removeBefore edge rows', () => {
  const OPTS = { before: '2026-10-26', file: 'file-a' };
  it('sorts every kind of row into its place', async () => {
    const plan = await planRemoveBefore(db, OPTS);
    expect(plan.expenses.map(e => [e.id, e.why]).sort()).toEqual([[hex(4), 'its line goes with the removed report']]);
    expect(plan.keptOther.map(e => e.id)).toContain(hex(3));
    expect(plan.keptReal.map(e => e.id)).toEqual([hex(2)]);
    expect(plan.sharedLines.sort()).toEqual(['s1', 's2']);
  });
  it('points a shared line at the upload that stays, whichever way round it was', async () => {
    await applyRemoveBefore(db, OPTS, 'test');
    const kept = Object.fromEntries((await db.select().from(lines)).map(l => [l.reference, l]));
    expect(kept['s1']).toMatchObject({ firstImportId: 'imp-b', lastImportId: 'imp-b' });
    expect(kept['s2']).toMatchObject({ firstImportId: 'imp-b', lastImportId: 'imp-b' });
    expect(Object.keys(kept).sort()).toEqual(['k3', 'k7', 's1', 's2']);
  });
});
