/** receiptCounts: the reasons a charge has no expense, today's day by default, and a loose expense no line points at. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, companyCards } from '../schema/cardsSuppliers.ts';
import { roles, users } from '../schema/reference.ts';
import { receiptCounts } from './receiptCounts.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const NO_HOLDER = hex(10), HELD = hex(11);
const AT = new Date('2026-11-25T18:00:00Z');
let client: PGlite, db: Db;
const line = (reference: string, over: Record<string, unknown> = {}) => ({
  reference, issuer: 'amex', day: '2026-11-05', digits: '92069', cents: 1000, kind: 'charge', firstImportId: 'today', lastImportId: 'today', expenseId: null, ...over
});

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
  await db.insert(users).values({ id: hex(77), username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep' });
  await db.insert(companyCards).values([
    { id: NO_HOLDER, label: 'NOHOLD92069', issuer: 'amex', lastDigits: '92069' },
    { id: HELD, label: 'HELD11111', issuer: 'amex', lastDigits: '11111', userId: hex(77) }
  ]);
  await db.insert(imports).values([{ id: 'today', issuer: 'amex', fileName: 'activity.xlsx', lines: 4, added: 4, byId: hex(900), byName: 'Ann', at: AT }]);
  await db.insert(lines).values([
    line('a'),                                                       // no card at all
    line('b', { cardId: NO_HOLDER }),                                // a card nobody holds
    line('c', { cardId: HELD, day: '2020-01-01' }),                  // before the bank's start day
    line('d', { cardId: HELD })                                      // none of those
  ]);
  await db.insert(cardExpenses).values([
    { id: hex(1), cardId: HELD, cardLabel: 'HELD11111', holderName: 'Krish', day: '2026-11-05', month: '2026-11', merchant: 'Loose', cents: 500, status: 'waiting', lostReason: 'Lost it' },
    { id: hex(2), cardId: HELD, cardLabel: 'HELD11111', holderName: 'Krish', day: '2026-11-06', month: '2026-11', merchant: 'Loose 2', cents: 600, status: 'waiting' }
  ]);
});
afterEach(async () => { await client.close(); });

describe('receiptCounts', () => {
  it('says why each charge without an expense has none', async () => {
    const r = await receiptCounts(db, { day: '2026-11-25' });
    expect(Object.fromEntries(r.noExpense.map((n) => [n.reference, n.why]))).toMatchObject({
      a: 'its card is not set up', b: 'its card has no holder yet', c: expect.stringContaining('before the start day'), d: expect.stringContaining('no reason found')
    });
    expect(r.charges.none).toBe(4);
  });
  it('lists expenses no line points at, with whether they hold a receipt or a lost reason', async () => {
    const r = await receiptCounts(db, { day: '2026-11-25' });
    expect(r.unlinked.map((u) => [u.merchant, u.hasReceipt])).toEqual(expect.arrayContaining([['Loose', true], ['Loose 2', false]]));
  });
  it('with no day it counts today, which has no uploads here', async () => {
    const r = await receiptCounts(db);
    expect(r.uploads).toEqual([]);
    expect(r.lines.total).toBe(0);
  });
});
