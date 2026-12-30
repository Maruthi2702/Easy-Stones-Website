/**
 * A receipt saves its cardholder's role's second-approval limit the first time it waits for approval, and keeps it
 * (src/utils/secondApprovalLimit.ts, 2026-12-26). In-memory Postgres, through the data layer every write goes through.
 */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { locations, roles, users } from '../schema/reference.ts';
import * as pg from './postgres.ts';
import * as rolesPg from '../staff/roles.postgres.ts';
import type { ExpenseHistoryEntry } from './types.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEA = hex(60), CAT = hex(20), REP = hex(71), TRAVEL = hex(72), CARD = hex(11), CARD2 = hex(12);
let client: PGlite, db: Db;
const doc = (over: Record<string, unknown> = {}) => ({
  userId: REP, holderName: 'Rep', cardId: CARD, cardLabel: 'C11', location: 'Seattle', date: '2026-12-20', month: '2026-12',
  merchant: 'Shell', cents: 30_000, status: 'waiting', category: 'fuel', receiptUrl: '/api/card-receipts/files/a.jpg', history: [], ...over
});
const entry: ExpenseHistoryEntry = { at: new Date(), by: 'Test', action: 'edited', changes: 'test' };
const setRoleLimit = (name: string, cents: number) => db.update(roles).set({ secondApprovalCents: cents }).where(eq(roles.name, name));

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values([
    { id: hex(50), name: 'sales_rep', displayName: 'Sales rep' },
    { id: hex(51), name: 'sales_rep_travel', displayName: 'Sales rep, travel', secondApprovalCents: 50_000 }
  ]);
  await db.insert(locations).values({ id: SEA, name: 'Seattle' });
  await db.insert(users).values([
    { id: REP, username: 'rep', displayName: 'Rep', passwordHash: 'x', role: 'sales_rep' },
    { id: TRAVEL, username: 'trav', displayName: 'Trav', passwordHash: 'x', role: 'sales_rep_travel' }
  ]);
  await db.insert(companyCards).values([
    { id: CARD, label: 'C11', issuer: 'amex', lastDigits: '00011', userId: REP },
    { id: CARD2, label: 'C12', issuer: 'amex', lastDigits: '00012', userId: TRAVEL }
  ]);
  await db.insert(receiptCategories).values({ id: CAT, name: 'fuel', label: 'Fuel', order: 0 });
});
afterEach(async () => { await client.close(); });

describe('the limit a receipt saves', () => {
  it('every role starts at $150', async () => {
    const [row] = await db.select().from(roles).where(eq(roles.name, 'sales_rep'));
    expect(row!.secondApprovalCents).toBe(15_000);
  });

  it('a receipt sent for approval saves its cardholder’s role’s limit', async () => {
    expect((await pg.addExpense(db, hex(1), doc()))!.secondLimitCents).toBe(15_000);
    expect((await pg.addExpense(db, hex(2), doc({ userId: TRAVEL, cardId: CARD2, cardLabel: 'C12' })))!.secondLimitCents).toBe(50_000);
  });

  it('a draft or a missing receipt saves none until it is sent, then the role’s limit at that moment', async () => {
    const draft = await pg.addExpense(db, hex(3), doc({ status: 'draft' }));
    expect(draft!.secondLimitCents).toBeNull();
    const missing = await pg.addExpense(db, hex(4), doc({ status: 'missing', receiptUrl: '' }));
    expect(missing!.secondLimitCents).toBeNull();
    await setRoleLimit('sales_rep', 25_000);
    expect((await pg.changeExpense(db, hex(3), { status: 'waiting' }, entry))!.secondLimitCents).toBe(25_000);
  });

  it('a change to the role later, or the person moving roles, leaves a sent receipt as it was', async () => {
    await pg.addExpense(db, hex(5), doc());
    await setRoleLimit('sales_rep', 90_000);
    await db.update(users).set({ role: 'sales_rep_travel' }).where(eq(users.id, REP));
    const approved = await pg.changeExpense(db, hex(5), { status: 'approved' }, entry);
    expect(approved!.secondLimitCents).toBe(15_000);
    // Sent back and sent again: still the limit it was first judged by.
    await pg.changeExpense(db, hex(5), { status: 'sent_back' }, entry);
    expect((await pg.changeExpense(db, hex(5), { status: 'waiting' }, entry))!.secondLimitCents).toBe(15_000);
  });

  it('a write can never replace a saved limit', async () => {
    await pg.addExpense(db, hex(6), doc());
    const after = await pg.changeExpense(db, hex(6), { secondLimitCents: 0, note: 'x' }, entry);
    expect(after!.secondLimitCents).toBe(15_000);
    expect(after!.note).toBe('x');
  });

  it('a cardholder who is gone (or a receipt with no cardholder) saves $150', async () => {
    // Every person has a role (users.role is required and points at roles), so a missing person is the only way to have none.
    expect((await pg.addExpense(db, hex(8), doc({ userId: hex(99) })))!.secondLimitCents).toBe(15_000);
    expect((await pg.addExpense(db, hex(7), doc({ userId: '' })))!.secondLimitCents).toBe(15_000);
  });

  it('the database refuses a role limit that isn’t whole dollars from $0 to $100,000', async () => {
    await expect(setRoleLimit('sales_rep', -100)).rejects.toThrow();
    await expect(setRoleLimit('sales_rep', 15_050)).rejects.toThrow();
    await expect(setRoleLimit('sales_rep', 10_000_100)).rejects.toThrow();
    await setRoleLimit('sales_rep', 0);
    expect((await pg.addExpense(db, hex(9), doc()))!.secondLimitCents).toBe(0);
  });

  it('a role is read with its limit, a new role starts at $150, and a role save keeps or changes it', async () => {
    expect((await rolesPg.findRole(db, { name: 'sales_rep_travel' }))!.secondApprovalCents).toBe(50_000);
    expect((await rolesPg.findRole(db, { name: 'sales_rep' }))!.secondApprovalCents).toBe(15_000);
    const fresh = await rolesPg.newRoleDoc(db, { name: 'Office', displayName: 'Office' }).save();
    expect(fresh.secondApprovalCents).toBe(15_000);
    const copy = await rolesPg.newRoleDoc(db, { name: 'travel_copy', displayName: 'Travel copy', secondApprovalCents: 50_000 }).save();
    expect((await rolesPg.findRole(db, { name: 'travel_copy' }))!.secondApprovalCents).toBe(50_000);
    const edit = (await rolesPg.roleDocFor(db, { name: 'sales_rep' }))!;
    edit.displayName = 'Sales rep (renamed)';
    await edit.save();
    expect((await rolesPg.findRole(db, { name: 'sales_rep' }))!.secondApprovalCents).toBe(15_000);
    edit.secondApprovalCents = 0;
    await edit.save();
    expect((await rolesPg.findRole(db, { name: 'sales_rep' }))!.secondApprovalCents).toBe(0);
    expect(copy._id).toBeTruthy();
  });

  it('a bad limit that gets past the route is written as $150, like the copy reads one (the route refuses it first)', async () => {
    // POST / PUT /api/admin/roles refuse it with roleLimitPatch before any save; the row builder reads it as the copy does.
    const edit = (await rolesPg.roleDocFor(db, { name: 'sales_rep_travel' }))!;
    edit.secondApprovalCents = 12_345;
    await edit.save();
    expect((await rolesPg.findRole(db, { name: 'sales_rep_travel' }))!.secondApprovalCents).toBe(15_000);
  });
});
