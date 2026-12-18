// Migration 0055 (2026-12-18): the lookups "which receipt holds this file" (every receipt opened, every save naming a file) can be
// answered from an index, and still give the same rows. On an in-memory Postgres.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { expensesByReceipt, findExpenseByReceipt } from './postgres.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
const URL1 = '/api/card-receipts/files/one.webp';
const URL2 = '/api/card-receipts/files/two.webp';
let client: PGlite, db: Db;

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(receiptCategories).values({ id: hex(20), name: 'fuel', label: 'Fuel' });
  const row = (n: number, over: Record<string, unknown> = {}) => ({
    id: hex(n), cardId: CARD, cardLabel: 'MARU92069', holderName: 'Maria', day: '2026-11-05', month: '2026-11', merchant: 'Shell', cents: 1000, status: 'waiting', category: 'fuel', ...over
  });
  await db.insert(cardExpenses).values([
    row(1, { receiptUrl: URL1, createdAt: new Date('2026-11-05') }),
    row(2, { receiptUrl: '/api/card-receipts/files/other.webp', moreReceipts: [{ url: URL1 }, { url: URL2, hash: 'h' }], createdAt: new Date('2026-11-06') }),
    row(3, { receiptUrl: URL2, createdAt: new Date('2026-11-09') })
  ]);
});
afterEach(async () => { await client.close(); });

const plan = async (query: string) => {
  const rows = (await client.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${query}`)).rows;
  return rows.map((r) => r['QUERY PLAN']).join('\n');
};

describe('receipt file indexes', () => {
  it('exist on card_expenses: a btree on receipt_url and a GIN on more_receipts', async () => {
    const { rows } = await client.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes where tablename = 'card_expenses' and indexname in ('card_expenses_receipt_url_idx', 'card_expenses_more_receipts_idx')`);
    const by = Object.fromEntries(rows.map((r) => [r.indexname, r.indexdef]));
    expect(by.card_expenses_receipt_url_idx).toMatch(/btree \(receipt_url\)/);
    expect(by.card_expenses_more_receipts_idx).toMatch(/gin \(more_receipts jsonb_path_ops\)/);
  });

  it('the lookups can use them (the planner is told not to scan the table, so a small table still shows it)', async () => {
    await client.exec('SET enable_seqscan = off');
    const byUrl = await plan(`select id from card_expenses where receipt_url = '${URL1}'`);
    expect(byUrl).toContain('card_expenses_receipt_url_idx');
    const byMore = await plan(`select id from card_expenses where more_receipts @> '[{"url":"${URL1}"}]'::jsonb`);
    expect(byMore).toContain('card_expenses_more_receipts_idx');
  });

  it('give the same answers as before: the first file or any other file, newest first', async () => {
    expect((await expensesByReceipt(db, URL1)).map((e) => String(e.id ?? e._id)).sort()).toEqual([hex(1), hex(2)]);
    expect((await expensesByReceipt(db, URL2)).map((e) => String(e.id ?? e._id))).toEqual([hex(3), hex(2)]);
    expect(String((await findExpenseByReceipt(db, URL2))?._id)).toBe(hex(3));
    expect(await findExpenseByReceipt(db, '/api/card-receipts/files/none.webp')).toBeNull();
  });
});
