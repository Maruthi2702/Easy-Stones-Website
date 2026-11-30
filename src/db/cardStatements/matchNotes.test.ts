/** The backfill of "Matched to …" Activity lines for matches made before the check wrote them, on an in-memory Postgres. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { asc, eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards } from '../schema/cardsSuppliers.ts';
import { planMatchNotes, applyMatchNotes } from './matchNotes.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
const UPLOAD_AT = new Date('2026-11-28T18:00:00Z');
let client: PGlite, db: Db;

const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(n), cardId: CARD, cardLabel: 'MARU92069', holderName: 'Krish', day: '2026-11-25', month: '2026-11', merchant: `M${n}`, cents: 1000 + n, status: 'waiting',
  receiptUrl: 'https://files.test/a.webp', createdAt: new Date('2026-11-25T16:36:00Z'), updatedAt: new Date('2026-11-25T16:36:00Z'), ...over
});
const line = (reference: string, expenseId: string | null, over: Record<string, unknown> = {}) => ({
  reference, issuer: 'amex', day: '2026-11-26', digits: '92069', cents: 1000, kind: 'charge', firstImportId: 'imp', lastImportId: 'imp', expenseId, ...over
});
const entry = (n: number, position: number, at: string, action: string, changes = '', by = 'Krish') => ({ expenseId: hex(n), position, at: new Date(at), by, action, changes });
const historyOf = (n: number) => db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(n))).orderBy(asc(cardExpenseHistory.position));

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(imports).values({ id: 'imp', issuer: 'amex', fileName: 'a.xlsx', lines: 9, added: 9, byId: hex(900), byName: 'Karunakar', at: UPLOAD_AT });
  await db.insert(cardExpenses).values([
    expense(1),                                      // a receipt saved first, matched by the statement upload, no trace → noted
    expense(2),                                      // a Missing receipt row the check made, since completed → says so already
    expense(3),                                      // matched by hand → says so already
    expense(4, { status: 'missing', receiptUrl: '' }), // a Missing receipt row → never
    expense(5, { statementKind: 'refund', status: 'waiting', receiptUrl: '' }), // a refund row → never
    expense(6, { voidedAt: new Date('2026-11-29T00:00:00Z') }), // voided → never
    expense(7)                                       // created after the upload (set below), so the note is dated its creation → noted
  ]);
  await db.update(cardExpenses).set({ createdAt: new Date('2026-11-29T09:00:00Z') }).where(eq(cardExpenses.id, hex(7)));
  await db.insert(lines).values([
    line('R1', hex(1)), line('R2', hex(2)), line('R3', hex(3)), line('R4', hex(4)), line('R5', hex(5), { kind: 'credit' }), line('R6', hex(6)), line('R7', hex(7)),
    line('R8', null)                                 // nothing answers it
  ]);
  await db.insert(cardExpenseHistory).values([
    entry(1, 0, '2026-11-25T16:36:00Z', 'added', 'sent for approval'),
    entry(1, 1, '2026-11-29T10:00:00Z', 'edited', 'category Meals → Travel'),
    entry(2, 0, '2026-11-28T18:00:00Z', 'added', 'Missing receipt: Amex charge R2', 'Karunakar'),
    entry(3, 0, '2026-11-25T16:36:00Z', 'added', 'sent for approval'),
    entry(3, 1, '2026-11-29T10:00:00Z', 'edited', 'Matched by hand to Amex charge R3 · total $10.03 → $10.00'),
    entry(7, 0, '2026-11-29T09:00:00Z', 'added', 'sent for approval')
  ]);
});
afterEach(async () => { await client.close(); });

describe('matchNotes', () => {
  it('lists only receipts a line answers that never mention it', async () => {
    const plan = await planMatchNotes(db);
    expect(plan.notes.map(n => n.reference)).toEqual(['R1', 'R7']);
    expect(plan.linked).toBe(4);       // R1, R2, R3, R7: the Missing, refund and voided rows are left out, and R8 has no receipt
    expect(plan.alreadyTold).toBe(2);  // R2, R3
    expect(plan.notes[0]).toMatchObject({ by: 'Amex check', changes: 'Matched to Amex charge R1 (statement day 11-26-2026) on the statement (noted afterwards)' });
  });

  it('dates the note when both were on file, and keeps the receipt’s history in time order', async () => {
    const out = await applyMatchNotes(db);
    expect(out).toEqual({ written: 2, skipped: 0 });
    // R1: created Nov 25, line first uploaded Nov 28 18:00 → between "added" (Nov 25) and the Nov 29 edit.
    const h1 = await historyOf(1);
    expect(h1.map(h => `${h.position}:${h.action}`)).toEqual(['0:added', '1:matched', '2:edited']);
    expect(new Date(h1[1]!.at).toISOString()).toBe(UPLOAD_AT.toISOString());
    // R7: created after the upload, so dated its own creation; nothing later, so it is last (and after its own "added", which shares the time).
    const h7 = await historyOf(7);
    expect(h7.map(h => h.action)).toEqual(['added', 'matched']);
    expect(new Date(h7[1]!.at).toISOString()).toBe('2026-11-29T09:00:00.000Z');
    // Left alone.
    expect((await historyOf(2)).map(h => h.action)).toEqual(['added']);
    expect((await historyOf(3)).map(h => h.action)).toEqual(['added', 'edited']);
    expect(await historyOf(4)).toEqual([]);
  });

  it('moves nothing else: the receipt, its updatedAt and the line stay as they were', async () => {
    const [before] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(1)));
    await applyMatchNotes(db);
    const [after] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(1)));
    expect(after).toEqual(before);
    expect((await db.select().from(lines).where(eq(lines.reference, 'R1')))[0]!.expenseId).toBe(hex(1));
  });

  it('running it twice writes nothing the second time', async () => {
    await applyMatchNotes(db);
    expect((await planMatchNotes(db)).notes).toEqual([]);
    expect(await applyMatchNotes(db)).toEqual({ written: 0, skipped: 0 });
    expect((await historyOf(1)).filter(h => h.action === 'matched')).toHaveLength(1);
  });

  it('skips a note whose line moved on since the list was read', async () => {
    const plan = await planMatchNotes(db);
    await db.update(lines).set({ expenseId: null }).where(eq(lines.reference, 'R1'));
    expect(await applyMatchNotes(db, plan)).toEqual({ written: 1, skipped: 1 });
    expect((await historyOf(1)).map(h => h.action)).toEqual(['added', 'edited']);
  });
});
