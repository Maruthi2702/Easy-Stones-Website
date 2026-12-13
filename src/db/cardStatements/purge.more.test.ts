/** purge: the refusals with nobody named, a restore of a receipt that is already back, a stored receipt with little on it, and prune's other modes. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, cardExpenseDeletions } from '../schema/cardsSuppliers.ts';
import { planPurge, planPrune, applyPrune, planRestore, applyRestore, CLEANUP_REASON } from './purge.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
let client: PGlite, db: Db;
const expense = (id: string, over: Record<string, unknown> = {}) => ({ id, cardLabel: 'MARU92069', day: '2026-11-05', month: '2026-11', merchant: 'X', cents: 1000, status: 'waiting', createdBy: 'Krish', ...over });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
});
afterEach(async () => { await client.close(); });

describe('purge refusals', () => {
  it('asks whose uploads and whose receipts', async () => {
    await expect(planPurge(db, '   ')).rejects.toThrow('Say whose uploads (a name).');
    await expect(planPrune(db, [])).rejects.toThrow('Say whose receipts.');
  });
  it('a name nobody uploaded under is an empty plan', async () => {
    expect((await planPurge(db, 'nobody')).imports).toEqual([]);
  });
});

describe('prune modes', () => {
  beforeEach(async () => {
    await db.insert(cardExpenses).values([
      expense(hex(1)), expense(hex(2), { createdBy: 'Ann' }), expense(hex(3), { createdBy: '' }), expense(hex(4), { status: 'approved' }), expense(hex(5), { status: 'draft' })
    ]);
  });
  it('keep mode removes everyone else’s, never approved ones or ones with no creator', async () => {
    const plan = await planPrune(db, ['Krish']);
    expect(plan.remove.map((r) => r.id)).toEqual([hex(2)].concat(plan.remove.length > 1 ? [] : []));
    expect(plan).toMatchObject({ keptApproved: 1, noCreator: 1 });
  });
  it('delete mode removes only the named person’s, and a status filter keeps the others', async () => {
    const all = await planPrune(db, ['Krish'], 'delete');
    expect(all.remove.map((r) => r.id).sort()).toEqual([hex(1), hex(5)]);
    const onlyDraft = await planPrune(db, ['Krish'], 'delete', 'draft');
    expect(onlyDraft.remove.map((r) => r.id)).toEqual([hex(5)]);
    expect(onlyDraft.keptOtherStatus).toBe(1);
  });
  it('applying it saves each receipt before removing it, and leaves approved ones', async () => {
    const plan = await applyPrune(db, ['Krish'], 'Cleanup', 'tester', 'delete', 'draft');
    expect(plan.remove).toHaveLength(1);
    const left = await db.select().from(cardExpenses);
    expect(left.map((e) => e.id)).not.toContain(hex(5));
    expect((await db.select().from(cardExpenseDeletions)).map((d) => d.expenseId)).toEqual([hex(5)]);
  });
});

describe('restoring a cleanup', () => {
  const stored = (id: string, over: Record<string, unknown> = {}) => ({ _id: id, status: 'waiting', ...over });
  it('a stored receipt with little on it reads with blanks; one already back is skipped; one that names no charge is not relinked', async () => {
    await db.insert(cardExpenses).values(expense(hex(1)));
    await db.insert(cardExpenseDeletions).values([
      { expenseId: hex(1), expense: stored(hex(1)), deletedBy: 'script', reason: `${CLEANUP_REASON} test` },
      { expenseId: hex(2), expense: stored(hex(2), { userId: null, holderName: 'Dana', merchant: 'Shop', date: '2026-11-05', day: '2026-11-05', month: '2026-11', cents: 700, cardLabel: 'MARU92069', createdBy: 'Krish', history: [{ at: '2026-11-05T10:00:00Z', by: 'Krish', action: 'added', changes: 'no reference here' }] }), deletedBy: 'script', reason: `${CLEANUP_REASON} test` }
    ]);
    const plan = await planRestore(db, 'waiting');
    expect(plan.find((p) => p.id === hex(1))).toMatchObject({ holderName: '', merchant: '', day: '', cents: 0, hasReceipt: false });
    const done = await applyRestore(db, 'waiting');
    expect(done.skipped).toEqual([hex(1)]);
    expect(done.done).toEqual([{ id: hex(2), relinked: '' }]);
  });
});
