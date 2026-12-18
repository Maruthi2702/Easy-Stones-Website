import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { BACKFILL_NOTE } from './removeBefore.ts';
import { summariseBackfill, isUntouched, listBackfillRows, reopenBackfillRows, REOPEN_WORDS, listApprovedUncategorised, kindOfUncategorised, moveBackfillSentBackToMissing, listSentBackExpenses, SENT_BACK_TO_MISSING_WORDS, type BackfillRow } from './backfillRows.ts';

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

  describe('reopening to Waiting for approval', () => {
    it('a dry run reports the untouched rows and writes nothing', async () => {
      const r = await reopenBackfillRows(db);
      expect(r).toMatchObject({ candidates: 2, reopened: 0, skipped: [] });
      const rows = await db.select().from(cardExpenses);
      expect(rows.filter(x => x.status === 'approved').map(x => x.id).sort()).toEqual([hex(1), hex(2), hex(4), hex(5), hex(7)].sort());
    });

    it('reopens only the untouched ones: approval cleared, line kept, history says why', async () => {
      const r = await reopenBackfillRows(db, { apply: true, from: '2026-10-26', to: '2026-10-31' });
      expect(r).toMatchObject({ candidates: 1, reopened: 1, skipped: [] });
      const [one] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(1)));
      expect(one).toMatchObject({ status: 'waiting', approvedById: null });
      const history = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(1)));
      expect(history.map(h => h.action)).toEqual(['added', 'reopened']);
      expect(history[1]!.changes).toBe(REOPEN_WORDS);
      const [kept] = await db.select().from(lines).where(eq(lines.reference, 'R1'));
      expect(kept!.expenseId).toBe(hex(1));
      const [outside] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(2)));
      expect(outside!.status).toBe('approved');                      // outside the asked days
      const [touched] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(3)));
      expect(touched!.status).toBe('waiting');                       // was already touched, left as it was
      expect((await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(3)))).length).toBe(2);
    });

    it('skips a row that changed after it was listed or vanished, and lets any other error through', async () => {
      const { StaleExpenseError } = await import('../cardReceipts/types.ts');
      const seen: unknown[] = [];
      const change = (async (_db: unknown, id: string, _set: unknown, entry: { expectedUpdatedAt?: unknown }) => {
        seen.push(entry.expectedUpdatedAt);
        if (id === hex(1)) throw new StaleExpenseError();
        return null;
      }) as never;
      const r = await reopenBackfillRows(db, { apply: true, change });
      expect(r.reopened).toBe(0);
      expect(r.skipped).toEqual([{ id: hex(2), why: 'not found' }, { id: hex(1), why: 'changed since it was listed' }]);
      expect(seen.every(v => v instanceof Date)).toBe(true);        // every change carries the version it was listed at
      const boom = (async () => { throw new Error('db down'); }) as never;
      await expect(reopenBackfillRows(db, { apply: true, change: boom })).rejects.toThrow('db down');
    });

    it('counts the other approved expenses that have no category without touching them', async () => {
      await db.insert(cardExpenses).values({ id: hex(20), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-11-02', month: '2026-11', merchant: 'Other', cents: 500, status: 'approved', receiptUrl: 'https://files.test/x.jpg' });
      const r = await reopenBackfillRows(db, { apply: true });
      expect(r.otherUncategorisedApproved).toBe(3);                 // the file one, the lost-reason one and this one; not the 2 reopened
      const [other] = await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(20)));
      expect(other!.status).toBe('approved');
    });
  });

  describe('moving sent-back backfill rows to Missing receipt (one time)', () => {
    beforeEach(async () => {
      const mk = (n: number, over: Record<string, unknown> = {}) => ({ id: hex(n), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-10-30', month: '2026-10', merchant: `S${n}`, cents: 100 * n, status: 'sent_back', sentBackByName: 'Ann', sentBackComment: 'Where is it?', ...over });
      await db.insert(receiptCategories).values({ id: hex(99), name: 'Meals', label: 'Meals' });
      await db.insert(cardExpenses).values([
        mk(40),                                                       // a sent-back backfill row → moves
        mk(41, { day: '2026-10-10' }),                                // outside the asked days
        mk(42, { receiptUrl: 'https://files.test/b.jpg' }),           // has a real receipt → not a placeholder
        mk(43, { noReceipt: { reason: 'auto' } }),                    // marked no receipt needed → skipped
        mk(44, { category: 'Meals' })                                 // categorised → still moves, category kept
      ]);
      await db.insert(cardExpenseHistory).values([40, 41, 42, 43, 44].flatMap(n => [
        { expenseId: hex(n), position: 0, at: new Date(), by: 'Amex backfill', action: 'added', changes: `${BACKFILL_NOTE} (Amex charge R${n})` },
        { expenseId: hex(n), position: 1, at: new Date(), by: 'Ann', action: 'sent back', changes: 'Where is it?' }
      ]));
    });

    it('a dry run says what it would move and writes nothing', async () => {
      const r = await moveBackfillSentBackToMissing(db);
      expect(r).toMatchObject({ candidates: 3, moved: 0, skipped: [{ id: hex(43), why: 'marked no receipt needed' }] });
      const rows = await db.select().from(cardExpenses).where(eq(cardExpenses.status, 'sent_back'));
      expect(rows.map(x => x.id).sort()).toEqual([hex(40), hex(41), hex(42), hex(43), hex(44)].sort());
    });

    it('moves only the sent-back backfill rows with no receipt: sent-back details cleared, history says why', async () => {
      const r = await moveBackfillSentBackToMissing(db, { apply: true, from: '2026-10-26', to: '2026-10-31' });
      expect(r).toMatchObject({ candidates: 2, moved: 2 });
      const status = async (n: number) => (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(n))))[0]!;
      expect(await status(40)).toMatchObject({ status: 'missing', sentBackByName: null, sentBackComment: null, approvedById: null });
      expect(await status(44)).toMatchObject({ status: 'missing', category: 'Meals' });
      expect((await status(41)).status).toBe('sent_back');           // outside the days
      expect((await status(42)).status).toBe('sent_back');           // has a file
      expect((await status(43)).status).toBe('sent_back');           // no receipt needed
      const history = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(40)));
      expect(history.map(h => h.action)).toEqual(['added', 'sent back', 'reopened']);
      expect(history[2]!.changes).toBe(SENT_BACK_TO_MISSING_WORDS);
    });

    it('lists every unvoided sent-back expense with what its first history line says', async () => {
      await db.insert(cardExpenses).values({ id: hex(45), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-11-02', month: '2026-11', merchant: 'Voided', cents: 1, status: 'sent_back', voidedAt: new Date() });
      const rows = await listSentBackExpenses(db);
      expect(rows.map(r => r.id).sort()).toEqual([hex(40), hex(41), hex(42), hex(43), hex(44)].sort());
      expect(rows.find(r => r.id === hex(40))).toMatchObject({ backfill: true, hasFile: false, noReceipt: false, sentBackBy: 'Ann', comment: 'Where is it?', firstAction: 'added', historyLines: 2 });
      expect(rows.find(r => r.id === hex(42))?.hasFile).toBe(true);
      expect(rows.find(r => r.id === hex(43))?.noReceipt).toBe(true);
    });

    it('skips a row that changed after it was listed or vanished, and lets any other error through', async () => {
      const { StaleExpenseError } = await import('../cardReceipts/types.ts');
      const change = (async (_db: unknown, id: string) => { if (id === hex(40)) throw new StaleExpenseError(); return null; }) as never;
      const r = await moveBackfillSentBackToMissing(db, { apply: true, change });
      expect(r.moved).toBe(0);
      expect(r.skipped.map(s => s.why).sort()).toEqual(['changed since it was listed', 'marked no receipt needed', 'not found', 'not found'].sort());
      await expect(moveBackfillSentBackToMissing(db, { apply: true, change: (async () => { throw new Error('db down'); }) as never })).rejects.toThrow('db down');
    });
  });

  describe('every approved expense with no category', () => {
    it('lists them newest first with what kind each is, leaving out voided and categorised ones', async () => {
      await db.insert(cardExpenses).values([
        { id: hex(30), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-11-20', month: '2026-11', merchant: 'Fee', cents: 100, status: 'approved', statementKind: 'fee' },
        { id: hex(31), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-11-21', month: '2026-11', merchant: 'Plain', cents: 200, status: 'approved' },
        { id: hex(32), cardId: CARD, cardLabel: 'VISH92465', holderName: 'Vishnu', day: '2026-11-22', month: '2026-11', merchant: 'Marked', cents: 300, status: 'approved', noReceipt: { reason: 'auto' } }
      ]);
      const rows = await listApprovedUncategorised(db);
      expect(rows.slice(0, 3).map(r => r.id)).toEqual([hex(32), hex(31), hex(30)]);        // newest charge first
      const byId = Object.fromEntries(rows.map(r => [r.id, r.kind]));
      expect(byId[hex(30)]).toBe('Statement row · fee');
      expect(byId[hex(31)]).toBe('No receipt, no category (other)');
      expect(byId[hex(32)]).toBe('Marked no receipt needed');
      expect(byId[hex(1)]).toBe('Amex backfill');
      expect(byId[hex(7)]).toBe('Lost receipt');
      expect(byId[hex(4)]).toBe('Has a receipt file');
      expect(rows.find(r => r.id === hex(5))).toBeUndefined();     // voided
    });

    it('words each kind', () => {
      const base = { statementKind: '', hasFile: false, lostReason: '', noReceipt: false, firstChanges: '' };
      expect(kindOfUncategorised({ ...base, statementKind: 'refunded_charge' })).toBe('Statement row · refunded charge');
      expect(kindOfUncategorised(base)).toBe('No receipt, no category (other)');
    });
  });
});
