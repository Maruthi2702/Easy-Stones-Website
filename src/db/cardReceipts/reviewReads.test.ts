// Review of 2026-11-30, the Postgres reads behind three fixes: which receipts a category change must keep valid, every holder of a
// receipt file, and an export reading past the list's size. On an in-memory Postgres.
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { roles, users } from '../schema/reference.ts';
import { cardExpenseHistory, cardExpenses, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { countExpenses, finishedInCategory, expensesByReceipt, listExpenses, usualCategoryRows } from './postgres.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
let client: PGlite, db: Db;
const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(n), cardId: CARD, cardLabel: 'MARU92069', holderName: 'Maria', day: '2026-11-05', month: '2026-11', merchant: 'Shell', cents: 1000, status: 'waiting', category: 'fuel', ...over
});

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(receiptCategories).values([{ id: hex(20), name: 'fuel', label: 'Fuel' }, { id: hex(21), name: 'parking', label: 'Parking' }]);
  await db.insert(cardExpenses).values([
    expense(1), expense(2, { status: 'approved' }), expense(3, { status: 'draft' }), expense(4, { status: 'missing' }),
    expense(5, { voidedAt: new Date() }), expense(6, { category: 'parking' }),
    expense(7, { receiptUrl: '/api/card-receipts/files/f.webp', createdAt: new Date('2026-11-01') }),
    expense(8, { receiptUrl: '/api/card-receipts/files/f.webp', createdAt: new Date('2026-11-02') })
  ]);
});
afterEach(async () => { await client.close(); });

describe('Postgres reads for the review fixes', () => {
  it('finishedInCategory: waiting and approved, not voided, that category only', async () => {
    const got = (await finishedInCategory(db, 'fuel')).map((e) => String(e._id ?? e.id)).sort();
    expect(got).toEqual([hex(1), hex(2), hex(7), hex(8)]);
  });

  it('expensesByReceipt: every receipt holding the file, newest first', async () => {
    expect((await expensesByReceipt(db, '/api/card-receipts/files/f.webp')).map((e) => String(e._id ?? e.id))).toEqual([hex(8), hex(7)]);
    expect(await expensesByReceipt(db, '/api/card-receipts/files/none.webp')).toEqual([]);
  });

  it('listExpenses stops at the limit it is given', async () => {
    expect(await listExpenses(db, { kind: 'all' })).toHaveLength(8);
    expect(await listExpenses(db, { kind: 'all' }, 3)).toHaveLength(3);
  });
  it('countExpenses counts what listExpenses lists, without loading the receipts', async () => {
    for (const filter of [{ kind: 'all' }, { kind: 'waiting' }, { kind: 'month', month: '2026-11' }, { kind: 'month', month: '2026-10' }, { kind: 'range', from: '2026-11-01', to: '2026-11-30' }] as never[]) {
      expect(await countExpenses(db, filter)).toBe((await listExpenses(db, filter)).length);
    }
    expect(await countExpenses(db, { kind: 'waiting' } as never)).toBe(4);
  });

  it('each receipt gets only its own history lines', async () => {
    await db.insert(cardExpenseHistory).values([
      { expenseId: hex(1), position: 0, at: new Date('2026-11-05'), by: 'Maria', action: 'added' },
      { expenseId: hex(2), position: 0, at: new Date('2026-11-05'), by: 'Maria', action: 'added' },
      { expenseId: hex(2), position: 1, at: new Date('2026-11-06'), by: 'Sam', action: 'approved' }
    ]);
    const lines = new Map((await listExpenses(db, { kind: 'all' })).map((e) => [String(e._id ?? e.id), (e.history as unknown[]).length]));
    expect(lines.get(hex(1))).toBe(1);
    expect(lines.get(hex(2))).toBe(2);
    expect(lines.get(hex(3))).toBe(0);
  });
  it('usualCategoryRows: the person\'s own finished, unvoided, categorised receipts, newest first', async () => {
    const OTHER = hex(30);
    await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
    await db.insert(users).values({ id: OTHER, username: 'sam', displayName: 'Sam', passwordHash: 'x', role: 'sales_rep' });
    await db.insert(cardExpenses).values([expense(40, { userId: OTHER, category: 'fuel' }), expense(41, { userId: OTHER, category: 'fuel' })]);
    const got = await usualCategoryRows(db, OTHER);
    expect(got).toEqual([{ merchant: 'Shell', category: 'fuel', subcategory: '', day: '2026-11-05' }, { merchant: 'Shell', category: 'fuel', subcategory: '', day: '2026-11-05' }]);
    await db.insert(cardExpenses).values([
      expense(42, { userId: OTHER, status: 'missing' }), expense(43, { userId: OTHER, status: 'sent_back' }), expense(44, { userId: OTHER, voidedAt: new Date() }),
      expense(45, { userId: OTHER, category: null }), expense(46, { userId: OTHER, status: 'approved', category: 'parking', day: '2026-11-20', month: '2026-11', merchant: 'Lot 9' })
    ]);
    expect((await usualCategoryRows(db, OTHER)).map((r) => r.merchant)).toEqual(['Lot 9', 'Shell', 'Shell']);
    expect(await usualCategoryRows(db, OTHER, 1)).toHaveLength(1);
    expect(await usualCategoryRows(db, hex(31))).toEqual([]);
  });
});
