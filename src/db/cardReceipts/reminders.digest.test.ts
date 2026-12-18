// The digest's data layer on an in-memory Postgres (migration 0046 included): which receipts a digest reads, with the history only
// a waiting one needs, and the once-a-day claim. The last test feeds what was read into the rules, so a field that is renamed
// on one side and not the other shows up here.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { pgListOpen, claimDigest, releaseDigest, digestSent } from './reminders.ts';
import { planDigests } from '../../services/receiptDigestPlan.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10), SEATTLE = hex(1);
const maria = hex(31), dana = hex(32), ann = hex(33);
let client: PGlite, db: Db;
const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(n), cardId: CARD, cardLabel: 'MARU92069', userId: maria, holderName: 'Maria Lopez', locationId: SEATTLE, day: '2026-11-26', month: '2026-11',
  merchant: 'Shell', cents: 6120, status: 'missing', category: 'fuel', createdAt: new Date('2026-11-29T17:00:00Z'), ...over
});

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(schema.locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(schema.roles).values([
    { id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' },
    { id: 'cd'.repeat(12), name: 'manager', displayName: 'Manager', permissions: ['approve_card_receipts', 'approve_receipts_second_branch'] },
    { id: 'ef'.repeat(12), name: 'accounting', displayName: 'Accounting', permissions: ['approve_card_receipts', 'approve_receipts_accounting'] }
  ] as never);
  await db.insert(schema.users).values([
    { id: maria, username: 'maria', displayName: 'Maria Lopez', email: 'maria@x.test', passwordHash: 'x', role: 'sales_rep', homeLocationId: SEATTLE },
    { id: dana, username: 'dana', displayName: 'Dana Whitfield', email: 'dana@x.test', passwordHash: 'x', role: 'manager', homeLocationId: SEATTLE },
    { id: ann, username: 'ann', displayName: 'Ann Count', email: 'ann@x.test', passwordHash: 'x', role: 'accounting', homeLocationId: SEATTLE }
  ] as never);
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069', userId: maria });
  await db.insert(receiptCategories).values({ id: hex(20), name: 'fuel', label: 'Fuel' });
  await db.insert(cardExpenses).values([
    expense(1),
    expense(2, { status: 'sent_back', sentBackById: ann, sentBackByName: 'Ann Count', sentBackAt: new Date('2026-11-30T17:00:00Z'), sentBackComment: 'Wrong category' }),
    expense(3, { status: 'waiting', createdAt: new Date('2026-11-20T17:00:00Z') }),
    expense(4, { status: 'approved' }), expense(5, { status: 'draft' }), expense(6, { voidedAt: new Date() }), expense(7, { userId: null })
  ] as never);
  await db.insert(cardExpenseHistory).values([
    { expenseId: hex(3), position: 0, at: new Date('2026-11-20T17:00:00Z'), by: 'Maria', action: 'added', changes: 'sent for approval' },
    { expenseId: hex(3), position: 1, at: new Date('2026-11-24T17:00:00Z'), by: 'Ann', action: 'sent back', changes: 'Wrong category' },
    { expenseId: hex(3), position: 2, at: new Date('2026-11-27T17:00:00Z'), by: 'Maria', action: 'edited', changes: 'category · sent for approval' },
    { expenseId: hex(1), position: 0, at: new Date('2026-11-29T17:00:00Z'), by: 'Easy Surfaces', action: 'added', changes: 'Missing receipt' }
  ]);
}, 60_000);
afterAll(async () => { await client?.close(); });

describe('the receipts a digest reads', () => {
  it('missing, sent back and waiting only, never voided or without a cardholder', async () => {
    const list = await pgListOpen(db);
    expect(list.map((e) => String(e._id)).sort()).toEqual([hex(1), hex(2), hex(3)]);
    expect(list.find((e) => e._id === hex(2))!.sentBack).toMatchObject({ comment: 'Wrong category', byName: 'Ann Count' });
  });
  it('only a waiting receipt carries its history', async () => {
    const list = await pgListOpen(db);
    expect((list.find((e) => e._id === hex(3))!.history as unknown[]).map((h) => (h as { action: string }).action)).toEqual(['added', 'sent back', 'edited']);
    expect(list.find((e) => e._id === hex(1))!.history).toEqual([]);
  });
  it('the plan reads the staff and receipts from the database and the rules work out each digest', async () => {
    const r = await planDigests(db, { now: new Date('2026-12-01T17:00:00Z'), timeOff: async () => new Set() });
    const by = (id: string) => r.digests.find((d) => d.personId === id)!;
    // Maria: the Missing charge (day 2) and the sent-back receipt (day 1, push only).
    expect(by(maria).rows.map((x) => [x.section, x.merchant, x.ageDays])).toEqual([['upload', 'Shell', 2], ['sent_back', 'Shell', 1]]);
    expect(by(maria).rows.find((x) => x.section === 'sent_back')!.note).toBe('Wrong category');
    // The waiting receipt began waiting on 2026-11-27 from its history (4 days), not on the day it was made (11 days).
    expect(by(ann).rows.find((x) => x.section === 'approve')!.ageDays).toBe(4);
    expect(by(dana).rows.map((x) => x.section)).toEqual(['team']);
    expect(r.stamps.map((s) => s.expenseId).sort()).toEqual([hex(1), hex(1), hex(2)].sort());
  });
  it('someone who logged time off today is held back, asked about on their own branch day', async () => {
    const asked: [string[], string][] = [];
    const r = await planDigests(db, {
      now: new Date('2026-12-01T17:00:00Z'),
      timeOff: async (ids, day) => { asked.push([ids, day]); return new Set([maria]); }
    });
    expect(r.digests.find((d) => d.personId === maria)).toBeUndefined();
    expect(r.held).toContainEqual({ personId: maria, name: 'Maria Lopez', reason: 'time off' });
    expect(r.digests.find((d) => d.personId === dana)).toBeDefined();
    expect(asked).toEqual([[expect.arrayContaining([maria, dana, ann]), '2026-12-01']]);
  });
  it('nothing is read for time off when nothing is open', async () => {
    const r = await planDigests(db, { expenses: [], timeOff: async () => { throw new Error('should not be asked'); } });
    expect(r).toEqual({ digests: [], held: [], stamps: [] });
  });
});

describe('a digest is sent once a day', () => {
  it('claims once per person and day, and gives it back', async () => {
    expect(await digestSent(maria, '2026-12-01', db)).toBe(false);
    expect(await claimDigest(maria, '2026-12-01', db)).toBe(true);
    expect(await claimDigest(maria, '2026-12-01', db)).toBe(false);
    expect(await digestSent(maria, '2026-12-01', db)).toBe(true);
    expect(await claimDigest(maria, '2026-12-02', db)).toBe(true);
    expect(await claimDigest(dana, '2026-12-01', db)).toBe(true);
    await releaseDigest(maria, '2026-12-01', db);
    expect(await digestSent(maria, '2026-12-01', db)).toBe(false);
    expect(await claimDigest(maria, '2026-12-01', db)).toBe(true);
  });
});
