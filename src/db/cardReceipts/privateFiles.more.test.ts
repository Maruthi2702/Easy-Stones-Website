/** privateFiles: odd stored values — a bad more-receipts list, files with no hash, a holder nobody knows, voided ones — read as blanks and are still listed. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses } from '../schema/cardsSuppliers.ts';
import { planPrivateMove, publicKindOf } from './privateFiles.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const BASES = ['https://files.test'];
let client: PGlite, db: Db;
const expense = (n: number, over: Record<string, unknown> = {}) => ({ id: hex(n), cardLabel: 'MARU92069', holderName: 'Maruthi', day: `2026-11-0${n}`, month: '2026-11', merchant: `M${n}`, cents: 100, status: 'waiting', receiptUrl: '', ...over });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
});
afterEach(async () => { await client.close(); });

describe('publicKindOf', () => {
  it('nothing, a private file, a disk file, an old CDN link, ours and a stranger', () => {
    expect(publicKindOf('', BASES)).toBeNull();
    expect(publicKindOf('/api/card-receipts/files/img_1732000000000_aaaaaaaaaaaaaaaaaaaaaaaa.jpg', BASES)).toBeNull();
    expect(publicKindOf('/uploads/a.jpg', BASES)).toBe('disk');
    expect(publicKindOf('https://res.cloudinary.com/x/image/upload/a.jpg', BASES)).toBe('cloudinary');
    expect(publicKindOf('https://files.test/CardReceipts/a.jpg', BASES)).toBe('cdn');
    expect(publicKindOf('https://elsewhere.test/a.jpg')).toBe('other');
  });
});

describe('planPrivateMove with odd rows', () => {
  it('skips a more-receipts entry that is not a link, keeps a missing hash blank, and lists a voided one', async () => {
    await db.insert(cardExpenses).values([
      expense(1, { receiptUrl: 'https://files.test/CardReceipts/a.jpg', voidedAt: new Date(), moreReceipts: [null, { url: 5 }, { url: 'https://files.test/CardReceipts/b.jpg' }, { url: 'https://files.test/CardReceipts/c.jpg', hash: 'h' }] }),
      expense(2, { moreReceipts: { not: 'a list' }, receiptUrl: '/uploads/z.jpg' })
    ]);
    const plan = await planPrivateMove(db, BASES);
    const one = plan.items.find(i => i.expenseId === hex(1))!;
    expect(one.voided).toBe(true);
    expect(one.files.map(f => [f.slot, f.hash])).toEqual([['receipt', ''], [2, ''], [3, 'h']].map(([s, h]) => [s === 2 ? 0 : s === 3 ? 1 : s, h]));
    expect(plan.items.find(i => i.expenseId === hex(2))!.files).toHaveLength(1);
    expect(plan.withFiles).toBe(2);
  });
});
