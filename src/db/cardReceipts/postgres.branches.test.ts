/** The Postgres receipts data layer's refusals and edges, on an in-memory Postgres: what can't be stored, what is gone, what a statement line protects. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { roles, users } from '../schema/reference.ts';
import * as pg from './postgres.ts';
import { RepeatExpenseError, StaleExpenseError, MatchedExpenseError } from './types.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const HOLDER = hex(77), CARD = hex(10), CAT = hex(20);
let client: PGlite, db: Db;
const entry = { at: new Date('2026-11-10T10:00:00Z'), by: 'T', action: 'edited', changes: 'x' };
const doc = (n: number, over: Record<string, unknown> = {}) => ({ userId: HOLDER, holderName: 'Maruthi', cardId: CARD, cardLabel: 'MARU92069', date: '2026-11-05', month: '2026-11', merchant: `M${n}`, cents: 1000 + n, status: 'waiting', category: 'fuel', receiptUrl: `/api/card-receipts/files/img_1732000000000_${hex(n)}.jpg`, history: [], ...over });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
  await db.insert(users).values({ id: HOLDER, username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep' });
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069', userId: HOLDER });
  await db.insert(receiptCategories).values({ id: CAT, name: 'fuel', label: 'Fuel', order: 0 });
});
afterEach(async () => { await client.close(); });

describe('what cannot be stored', () => {
  it('a category, a card and a receipt with no usable id, holder or figures are refused', async () => {
    await expect(pg.addCategory(db, 'not-an-id', { name: 'x', label: 'X' })).rejects.toThrow(/category can’t be stored/);
    expect(await pg.changeCategory(db, hex(99), {})).toBeNull();
    await expect(pg.changeCategory(db, CAT, { _id: 'zz' })).rejects.toThrow(/category can’t be stored/);
    await expect(pg.addCard(db, hex(11), { userId: hex(98), label: 'X', issuer: 'amex' })).rejects.toThrow(/card can’t be stored/);
    expect(await pg.changeCard(db, hex(99), {})).toBeNull();
    await expect(pg.changeCard(db, CARD, { userId: hex(98) })).rejects.toThrow(/card can’t be stored/);
    await expect(pg.addExpense(db, hex(1), doc(1, { status: 'nonsense' }))).rejects.toThrow(/receipt can’t be stored/);
  });
});

describe('expenses', () => {
  it('a repeat of one day and amount is refused once, a taken id answers null, and a hole in the holder list matches nothing', async () => {
    expect(await pg.addExpense(db, hex(1), doc(1, { repeatCheck: true }))).toMatchObject({ merchant: 'M1' });
    expect(await pg.addExpense(db, hex(1), doc(1))).toBeNull();
    await expect(pg.addExpense(db, hex(2), doc(1, { merchant: 'again', cents: 1001, repeatCheck: true }))).rejects.toBeInstanceOf(RepeatExpenseError);
    expect(await pg.listExpenses(db, { kind: 'all', userIds: [] } as never)).toEqual([]);
    expect(await pg.listExpenses(db, { kind: 'all', userIds: [HOLDER] } as never)).toHaveLength(1);
    expect(await pg.expensesWithReceiptHash(db, '')).toEqual([]);
  });
  it('a change to something gone answers null, and to an older copy is refused', async () => {
    await pg.addExpense(db, hex(1), doc(1));
    expect(await pg.changeExpense(db, hex(99), {}, entry as never)).toBeNull();
    await expect(pg.changeExpense(db, hex(1), {}, { ...entry, expectedUpdatedAt: new Date(0) } as never)).rejects.toBeInstanceOf(StaleExpenseError);
    await expect(pg.changeExpense(db, hex(1), { status: 'nonsense' }, entry as never)).rejects.toThrow(/receipt can’t be stored/);
  });
  it('a charge on a statement keeps its day, total and card; a Missing row may still be removed', async () => {
    await pg.addExpense(db, hex(1), doc(1));
    await pg.addExpense(db, hex(2), doc(2, { status: 'missing' }));
    await db.insert(imports).values({ id: 'imp', issuer: 'amex', lines: 2, added: 2 });
    const ln = (ref: string, expenseId: string) => ({ reference: ref, issuer: 'amex', day: '2026-11-05', digits: '92069', cents: 1000, kind: 'charge', firstImportId: 'imp', lastImportId: 'imp', expenseId });
    await db.insert(lines).values([ln('a', hex(1)), ln('b', hex(2))]);
    await expect(pg.changeExpense(db, hex(1), { cents: 5 }, { ...entry, keepsMatch: true } as never)).rejects.toBeInstanceOf(MatchedExpenseError);
    await expect(pg.changeExpense(db, hex(1), {}, { ...entry, refusesLinked: 'always' } as never)).rejects.toBeInstanceOf(MatchedExpenseError);
    // A Missing row asked to go "unless missing" passes, and an unchanged field is no move.
    expect(await pg.changeExpense(db, hex(2), {}, { ...entry, refusesLinked: 'unlessMissing' } as never)).toMatchObject({ _id: hex(2) });
    expect(await pg.changeExpense(db, hex(1), { cents: 1001, date: '2026-11-05', cardId: CARD }, { ...entry, keepsMatch: true } as never)).toBeTruthy();
    await expect(pg.deleteExpense(db, hex(1), 'T', 'why')).rejects.toBeInstanceOf(MatchedExpenseError);
    expect(await pg.deleteExpense(db, hex(2), 'T', 'why')).toMatchObject({ _id: hex(2) });
    expect(await pg.deleteExpense(db, hex(99), 'T', 'why')).toBeNull();
  });
  it('restoring reads a bare stored copy, and answers null when the id is back already', async () => {
    const back = await pg.restoreExpenseDoc(db, { _id: hex(5), date: '2026-11-05', month: '2026-11', cents: 700, status: 'waiting', merchant: 'Gone', userId: HOLDER, cardId: CARD, history: [{ at: '2026-11-05T10:00:00Z', by: 'K', action: 'added', changes: '' }], approval: { by: HOLDER, at: '2026-11-05T11:00:00Z' } }, 'restored', 'script');
    expect(back).toMatchObject({ _id: hex(5), merchant: 'Gone' });
    expect(await pg.restoreExpenseDoc(db, { _id: hex(5), date: '2026-11-05', cents: 1, status: 'waiting' }, 'n', 'b')).toBeNull();
    expect(await pg.restoreExpenseDoc(db, { _id: hex(6), date: '2026-11-05', month: '2026-11', cents: 1, status: 'waiting' }, 'n', 'b')).toMatchObject({ _id: hex(6) });
  });
});

describe('categories', () => {
  it('deleting one moves its receipts, giving a history line to one that had none and counting on for one that had some', async () => {
    await db.insert(receiptCategories).values({ id: hex(21), name: 'meals', label: 'Meals', order: 1 });
    await pg.addExpense(db, hex(1), doc(1));                                           // has its "added"-less history: none
    await pg.addExpense(db, hex(2), doc(2, { history: [{ at: new Date(), by: 'K', action: 'added', changes: '' }] }));
    expect(await pg.categoryUses(db, 'fuel')).toBe(2);
    await pg.deleteCategory(db, CAT, 'fuel', { to: 'meals', entry: { at: new Date(), by: 'T', action: 'category moved' } as never });
    const rows = await db.select().from(cardExpenses);
    expect(rows.every(r => r.category === 'meals')).toBe(true);
    const hist = await db.select().from(cardExpenseHistory);
    expect(hist.filter(h => h.expenseId === hex(1)).map(h => [h.position, h.changes])).toEqual([[0, '']]);
    expect(hist.filter(h => h.expenseId === hex(2)).map(h => h.position).sort()).toEqual([0, 1]);
    await db.insert(receiptCategories).values({ id: hex(22), name: 'tmp', label: 'Tmp', order: 2 });
    await pg.deleteCategory(db, hex(22), 'tmp', null);
    await pg.deleteCategory(db, hex(98), 'nothing', { to: 'x', entry: { at: new Date(), by: 'T', action: 'a', changes: '' } as never });
  });
});
