/** The last branches of the small DB files: rowCounts's other driver shape, a category with no usable name, an upload with no period, cards held by one person or nobody, and expense records with every optional part set or empty. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { roles, users } from '../schema/reference.ts';
import { rowCounts } from './rowCounts.ts';
import { reconcile } from './reconcile.ts';
import { fillStatementMonths } from './statementMonths.ts';
import { addCategories } from '../cardReceipts/addCategories.ts';
import { expenseDoc, cardDoc, categoryDoc } from '../cardReceipts/cardDocs.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
let client: PGlite, db: Db;
beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
});
afterEach(async () => { await client.close(); });

describe('rowCounts', () => {
  it('reads a driver that answers a bare list of rows', async () => {
    const fake = { execute: async () => [{ kind: 'fee', n: '2', cents: '500' }] } as unknown as Db;
    expect(await rowCounts(fake)).toEqual({ fee: { n: 2, cents: 500 } });
  });
});

describe('addCategories', () => {
  it('a label with no letters gets the plain name, and a second one is skipped as taken', async () => {
    const r = await addCategories(db, ['!!!', '???'], 'test', { preview: false });
    expect(r.added).toEqual(['!!!']);
    expect(r.skipped).toEqual(['???']);
    expect((await db.select().from(receiptCategories))[0]!.name).toBe('category');
  });
});

describe('statementMonths', () => {
  it('an upload with no period and no month has nothing to give its lines, which go by their own day', async () => {
    await db.insert(imports).values({ id: 'x', issuer: 'amex', lines: 1, added: 1 });
    await db.insert(lines).values({ reference: 'r', issuer: 'amex', day: '2026-08-02', digits: '1', cents: 5, kind: 'charge', firstImportId: 'x', lastImportId: 'x' });
    const r = await fillStatementMonths(db);
    expect(r).toMatchObject({ uploads: 0, lines: 1, noUpload: 1 });
    expect(r.plan[0]).toMatchObject({ month: '2026-08' });
  });
});

describe('reconcile holders', () => {
  it('two cards of one person are no bad link; two with no holder are', async () => {
    await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
    await db.insert(users).values({ id: hex(77), username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep' });
    const [A, B, C, D] = [hex(10), hex(11), hex(12), hex(13)];
    await db.insert(companyCards).values([
      { id: A, label: 'A1', issuer: 'amex', lastDigits: '1', userId: hex(77) }, { id: B, label: 'B2', issuer: 'encore', lastDigits: '2', userId: hex(77) },
      { id: C, label: 'C3', issuer: 'amex', lastDigits: '3' }, { id: D, label: 'D4', issuer: 'amex', lastDigits: '4' }
    ]);
    await db.insert(imports).values({ id: 'imp', issuer: 'amex', lines: 2, added: 2 });
    const ex = (n: number, cardId: string) => ({ id: hex(n), cardId, cardLabel: 'X', holderName: 'K', day: '2026-11-05', month: '2026-11', merchant: 'M', cents: 100, status: 'waiting' });
    await db.insert(cardExpenses).values([ex(1, B), ex(2, D)]);
    const ln = (ref: string, cardId: string, expenseId: string) => ({ reference: ref, issuer: 'amex', day: '2026-11-05', digits: '1', cents: 100, kind: 'charge', firstImportId: 'imp', lastImportId: 'imp', cardId, expenseId });
    await db.insert(lines).values([ln('same', A, hex(1)), ln('none', C, hex(2))]);
    const r = await reconcile(db);
    expect(r.badLinks.map(b => b.reference)).toEqual(['none']);
  });
});

describe('records', () => {
  it('a bare expense reads with blanks and no decisions; one with decisions carries them', async () => {
    await db.insert(cardExpenses).values({ id: hex(1), cardLabel: 'X', holderName: 'K', day: '2026-11-05', month: '2026-11', merchant: 'M', cents: 100, status: 'waiting' });
    const [row] = await db.select().from(cardExpenses);
    const bare = expenseDoc({ ...row!, userId: null, cardId: null, category: null, customerId: null, addedById: null, approvedById: null, sentBackById: null, noReceipt: null, secondApproval: null, ask: null, reminders: null } as never, null, []);
    expect(bare).toMatchObject({ userId: '', cardId: '', location: '', category: '', customerId: '', addedById: '', approval: null, sentBack: null, noReceipt: null, secondApproval: null, ask: null, reminders: {} });
    const full = expenseDoc({ ...row!, approvedById: hex(5), approvedByName: null, approvedAs: null, approvalComment: null, sentBackById: hex(6), sentBackByName: null, sentBackComment: null } as never, 'Seattle', []);
    expect(full.approval).toMatchObject({ by: hex(5), byName: '', comment: '', as: null });
    expect(full.sentBack).toMatchObject({ by: hex(6), byName: '', comment: '' });
    expect(full.location).toBe('Seattle');
  });
  it('cards and categories read the same way', async () => {
    await db.insert(companyCards).values({ id: hex(10), label: 'A1', issuer: 'amex', lastDigits: '1' });
    await db.insert(receiptCategories).values({ id: hex(1), name: 'gas', label: 'Gas', order: 0 });
    expect(cardDoc((await db.select().from(companyCards))[0]!).userId).toBe('');
    expect(categoryDoc((await db.select().from(receiptCategories))[0]!)).toMatchObject({ name: 'gas' });
  });
});
