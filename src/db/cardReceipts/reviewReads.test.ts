// Review of 2026-11-30, the Postgres reads behind three fixes: which receipts a category change must keep valid, every holder of a
// receipt file, and an export reading past the list's size. On an in-memory Postgres.
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { finishedInCategory, expensesByReceipt, listExpenses } from './postgres.ts';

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
});
