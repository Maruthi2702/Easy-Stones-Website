// The reminders' reads and writes beyond the digest's: Postgres (an in-memory database) for the missing list, ids, the guarded
// "mark reminded" and the day stamps; MongoDB's side with the model faked, since it only builds queries.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import { useAppDbForTests } from '../appDb.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';

const mongo = vi.hoisted(() => ({ find: vi.fn(), updateOne: vi.fn() }));
vi.mock('../../models/CardReceipts.ts', () => ({ CardExpense: { find: mongo.find, updateOne: mongo.updateOne } }));

import {
  claimDigest, digestSent, listByIds, listMissingForReminders, listOpenForReminders, markReminded, pgListByIds, pgListMissing, pgMarkReminded, releaseDigest
} from './reminders.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10), SEATTLE = hex(1), maria = hex(31);
let client: PGlite, db: Db;
const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(n), cardId: CARD, cardLabel: 'MARU92069', userId: maria, holderName: 'Maria Lopez', locationId: SEATTLE, day: '2026-11-26', month: '2026-11',
  merchant: 'Shell', cents: 6120, status: 'missing', category: 'fuel', createdAt: new Date('2026-11-29T17:00:00Z'), ...over
});
const entry = { at: new Date('2026-12-01T17:00:00Z'), by: 'Maria', action: 'sent a reminder', changes: 'by email' };

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(schema.locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(schema.roles).values([{ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' }] as never);
  await db.insert(schema.users).values([{ id: maria, username: 'maria', displayName: 'Maria Lopez', email: 'maria@x.test', passwordHash: 'x', role: 'sales_rep', homeLocationId: SEATTLE }] as never);
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'encore', lastDigits: '92069', userId: maria });
  await db.insert(receiptCategories).values({ id: hex(20), name: 'fuel', label: 'Fuel' });
  await db.insert(cardExpenses).values([
    expense(1), expense(2, { status: 'waiting' }), expense(3, { voidedAt: new Date() }), expense(4, { userId: null }), expense(5, { reminders: { lastDay: '2026-12-01' } })
  ] as never);
  await db.insert(cardExpenseHistory).values({ expenseId: hex(1), position: 0, at: new Date('2026-11-29T17:00:00Z'), by: 'Easy Surfaces', action: 'added', changes: 'Missing receipt' });
}, 60_000);
afterAll(async () => { await client?.close(); useAppDbForTests(null); });
beforeEach(() => { useAppDbForTests(db); });
afterEach(() => { vi.unstubAllEnvs(); mongo.find.mockReset(); mongo.updateOne.mockReset(); });

describe('Postgres reads', () => {
  it('lists only Missing receipts with a cardholder that are not voided', async () => {
    const list = await pgListMissing(db);
    expect(list.map((e) => String(e._id)).sort()).toEqual([hex(1), hex(5)]);
  });

  it('finds receipts by id, ignoring case, repeats and anything that is not an id, and nothing for none', async () => {
    expect(await pgListByIds(db, [])).toEqual([]);
    expect(await pgListByIds(db, ['nope', '123'])).toEqual([]);
    const list = await pgListByIds(db, [hex(1).toUpperCase(), hex(1), hex(2), 'zz']);
    expect(list.map((e) => String(e._id)).sort()).toEqual([hex(1), hex(2)]);
  });

  it('the either-database readers go to Postgres once the area is on it, and add the card\'s bank', async () => {
    vi.stubEnv('DB_CARD_RECEIPTS', 'postgres');
    const missing = await listMissingForReminders();
    expect(missing.map((e) => String(e._id)).sort()).toEqual([hex(1), hex(5)]);
    expect((await listOpenForReminders()).length).toBeGreaterThanOrEqual(3);
    const byIds = await listByIds([hex(1)]);
    expect(byIds).toHaveLength(1);
  });
});

describe('the either-database writer and the bank of a card with none named', () => {
  it('marks a receipt reminded in Postgres once the area is on it', async () => {
    vi.stubEnv('DB_CARD_RECEIPTS', 'postgres');
    expect(await markReminded(hex(3), { lastDay: '2026-12-04' }, entry)).toBe(true);
  });
});

describe('pgMarkReminded', () => {
  it('merges the patch, adds one history line after the existing ones and leaves updatedAt alone', async () => {
    const before = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(1))))[0]!;
    expect(await pgMarkReminded(db, hex(1), { lastDay: '2026-12-02' }, entry)).toBe(true);
    const row = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(1))))[0]!;
    expect(row.reminders).toMatchObject({ lastDay: '2026-12-02' });
    expect(row.updatedAt).toEqual(before.updatedAt);
    const lines = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(1)));
    expect(lines.map((l) => [l.position, l.action])).toEqual([[0, 'added'], [1, 'sent a reminder']]);
  });

  it('starts the history at position 0 for a receipt that has none, and takes an upper-case id', async () => {
    expect(await pgMarkReminded(db, hex(2).toUpperCase(), { x: '1' }, entry)).toBe(true);
    const lines = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(2)));
    expect(lines.map((l) => l.position)).toEqual([0]);
  });

  it('a guard with no value writes only while the key is unset', async () => {
    expect(await pgMarkReminded(db, hex(2), { once: 'a' }, entry, { key: 'once' })).toBe(true);
    expect(await pgMarkReminded(db, hex(2), { once: 'b' }, entry, { key: 'once' })).toBe(false);
    const row = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(2))))[0]!;
    expect((row.reminders as Record<string, string>).once).toBe('a');
  });

  it('a guard that says what the key must hold writes only then', async () => {
    expect(await pgMarkReminded(db, hex(2), { once: 'c' }, entry, { key: 'once', equals: 'a' })).toBe(true);
    expect(await pgMarkReminded(db, hex(2), { once: 'd' }, entry, { key: 'once', equals: 'a' })).toBe(false);
  });

  it('a guard with a value writes unless the key already holds it, and a refused one adds no history line', async () => {
    const lines = async () => (await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(5)))).length;
    const n = await lines();
    expect(await pgMarkReminded(db, hex(5), { lastDay: '2026-12-01' }, entry, { key: 'lastDay', value: '2026-12-01' })).toBe(false);
    expect(await lines()).toBe(n);
    expect(await pgMarkReminded(db, hex(5), { lastDay: '2026-12-03' }, entry, { key: 'lastDay', value: '2026-12-03' })).toBe(true);
    expect(await lines()).toBe(n + 1);
  });

  it('answers false for an unknown receipt and refuses a guard key that is not a plain word', async () => {
    expect(await pgMarkReminded(db, hex(99), { a: '1' }, entry)).toBe(false);
    await expect(pgMarkReminded(db, hex(1), { a: '1' }, entry, { key: "x'; drop table" })).rejects.toThrow('Bad reminder key.');
  });
});

describe('the digest\'s day stamps, on the app connection', () => {
  it('claims a day once, reports it sent, and gives it back', async () => {
    expect(await digestSent(maria, '2026-12-05')).toBe(false);
    expect(await claimDigest(maria, '2026-12-05')).toBe(true);
    expect(await claimDigest(maria, '2026-12-05')).toBe(false);
    expect(await digestSent(maria, '2026-12-05')).toBe(true);
    await releaseDigest(maria, '2026-12-05');
    expect(await digestSent(maria, '2026-12-05')).toBe(false);
    expect(await claimDigest(maria, '2026-12-05')).toBe(true);
  });
});

describe('MongoDB side', () => {
  const lean = (rows: unknown[]) => ({ lean: async () => rows });

  it('lists Missing receipts and open ones with their bank from the cards', async () => {
    mongo.find.mockReturnValue(lean([{ _id: 'a', cardId: 'c1' }]));
    vi.resetModules();
    // the cards list is read through ./index.ts → the model's own find; stub the module that answers it
    const idx = await import('./index.ts');
    vi.spyOn(idx, 'listCards').mockResolvedValue([{ _id: 'c1', issuer: 'encore' }] as never);
    const { listMissingForReminders: missing, listOpenForReminders: open } = await import('./reminders.ts');
    expect(Array.isArray(await missing())).toBe(true);
    expect(Array.isArray(await open())).toBe(true);
    expect(mongo.find).toHaveBeenCalledWith({ status: 'missing', voidedAt: null, userId: { $nin: [null, ''] } });
    expect(mongo.find).toHaveBeenCalledWith(expect.objectContaining({ status: { $in: ['missing', 'sent_back', 'waiting'] } }));
  });

  it('looks receipts up by id only for real object ids, and not at all for none', async () => {
    mongo.find.mockReturnValue(lean([]));
    expect(await listByIds([])).toEqual([]);
    expect(await listByIds(['nope'])).toEqual([]);
    expect(mongo.find).not.toHaveBeenCalledWith(expect.objectContaining({ _id: expect.anything() }));
    await listByIds([hex(7)]);
    expect(mongo.find).toHaveBeenCalledWith({ _id: { $in: [hex(7)] } });
  });

  it('marks a receipt reminded: gives a null record an object first, applies the guard, pushes the history line', async () => {
    mongo.updateOne.mockResolvedValue({ modifiedCount: 1 });
    expect(await markReminded(hex(7), { lastDay: '2026-12-02', 'bad key': 'x' }, entry, { key: 'lastDay', value: '2026-12-02' })).toBe(true);
    expect(mongo.updateOne).toHaveBeenNthCalledWith(1, { _id: hex(7), reminders: null }, { $set: { reminders: {} } }, { timestamps: false });
    expect(mongo.updateOne).toHaveBeenNthCalledWith(2,
      { _id: hex(7), 'reminders.lastDay': { $ne: '2026-12-02' } },
      { $set: { 'reminders.lastDay': '2026-12-02' }, $push: { history: entry } }, { timestamps: false });
  });

  it('a guard that says what the key must hold asks for exactly that', async () => {
    mongo.updateOne.mockResolvedValue({ modifiedCount: 1 });
    expect(await markReminded(hex(7), { lastDay: '2026-12-02' }, entry, { key: 'lastDay', equals: '2026-12-01' })).toBe(true);
    expect(mongo.updateOne.mock.calls[1]![0]).toEqual({ _id: hex(7), 'reminders.lastDay': '2026-12-01' });
  });

  it('a guard with no value asks for the key to be unset; no change means false', async () => {
    mongo.updateOne.mockResolvedValue({ modifiedCount: 0 });
    expect(await markReminded(hex(7), { once: 'a' }, entry, { key: 'once' })).toBe(false);
    expect(mongo.updateOne.mock.calls[1]![0]).toEqual({ _id: hex(7), 'reminders.once': null });
  });

  it('refuses a bad id quietly and a bad guard key loudly', async () => {
    expect(await markReminded('not-an-id', { a: '1' }, entry)).toBe(false);
    expect(mongo.updateOne).not.toHaveBeenCalled();
    await expect(markReminded(hex(7), { a: '1' }, entry, { key: '1bad' })).rejects.toThrow('Bad reminder key.');
  });
});
