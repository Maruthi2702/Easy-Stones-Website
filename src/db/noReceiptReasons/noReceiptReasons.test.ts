// The "No receipt needed" reasons list on a real Postgres (PGlite): seeded once into an empty table, names that never change and
// never clash, rename / hide without losing the name a marked receipt stores, reorder, and lookups that ignore bad ids.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { addReason, changeReason, listReasons, reasonsByIds, reorderReasons } from './index.ts';
import { STARTING_NO_RECEIPT_REASONS } from '../../utils/noReceipt.ts';

let client: PGlite, db: Db;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
}, 60_000);
afterAll(async () => { await client?.close(); });

describe('No-receipt reasons list', () => {
  it('an empty table is filled once from the starting list, in its order', async () => {
    const first = await listReasons(db);
    expect(first.map((r) => r.label)).toEqual(STARTING_NO_RECEIPT_REASONS.map((r) => r.label));
    expect(first.map((r) => r.order)).toEqual([0, 1, 2, 3]);
    expect(first.every((r) => r.active)).toBe(true);
    expect(first.find((r) => r.label === 'Other')?.needsDetail).toBe(true);
    // Reading again changes nothing: it is not seeded a second time.
    expect((await listReasons(db)).map((r) => r.id)).toEqual(first.map((r) => r.id));
  });

  it('adds a reason after the last one, with a name made from its label', async () => {
    const r = await addReason({ label: 'Gift card top-up', needsDetail: true, updatedBy: 'Accounting' }, db);
    expect(r).toMatchObject({ label: 'Gift card top-up', needsDetail: true, active: true, order: 4 });
    expect(r.name).toBe('gift_card_top_up');
    expect((await listReasons(db)).at(-1)!.id).toBe(r.id);
  });

  it('two reasons with the same words get different names, so a marked receipt never points at the wrong one', async () => {
    const a = await addReason({ label: 'Petty cash', needsDetail: false, updatedBy: 'x' }, db);
    const b = await addReason({ label: 'Petty cash', needsDetail: false, updatedBy: 'x' }, db);
    const c = await addReason({ label: 'Petty  cash', needsDetail: false, updatedBy: 'x' }, db);
    expect(new Set([a.name, b.name, c.name]).size).toBe(3);
    expect(b.name).toBe(`${a.name}_2`);
    expect(c.name).toBe(`${a.name}_3`);
  });

  it('renaming keeps the stored name; hiding keeps the reason in the list', async () => {
    const [first] = await listReasons(db);
    const renamed = await changeReason(first!.id, { label: 'Subscription (recurring)', needsDetail: false, updatedBy: 'Accounting' }, db);
    expect(renamed).toMatchObject({ id: first!.id, name: first!.name, label: 'Subscription (recurring)' });
    const hidden = await changeReason(first!.id, { label: 'Subscription (recurring)', needsDetail: false, active: false, updatedBy: 'Accounting' }, db);
    expect(hidden).toMatchObject({ active: false, name: first!.name });
    expect((await listReasons(db)).some((r) => r.id === first!.id && !r.active)).toBe(true);
    // Leaving `active` out doesn't switch it back on.
    const again = await changeReason(first!.id, { label: 'Subscription (recurring)', needsDetail: true, updatedBy: 'Accounting' }, db);
    expect(again).toMatchObject({ active: false, needsDetail: true });
    expect(await changeReason(first!.id, { label: 'Subscription (recurring)', needsDetail: false, active: true, updatedBy: 'Accounting' }, db)).toMatchObject({ active: true });
  });

  it('a change to a reason that does not exist answers null, never throws', async () => {
    expect(await changeReason('0'.repeat(24), { label: 'x', needsDetail: false, updatedBy: 'x' }, db)).toBeNull();
    expect(await changeReason('not-an-id', { label: 'x', needsDetail: false, updatedBy: 'x' }, db)).toBeNull();
  });

  it('reorders the whole list', async () => {
    const before = (await listReasons(db)).map((r) => r.id);
    const after = [...before].reverse();
    await reorderReasons(after, db);
    expect((await listReasons(db)).map((r) => r.id)).toEqual(after);
    expect((await listReasons(db)).map((r) => r.order)).toEqual(after.map((_, i) => i));
  });

  it('looks reasons up by id, ignoring ids that are not ids', async () => {
    const [a, b] = await listReasons(db);
    const found = await reasonsByIds([a!.id, b!.id, 'nope', ''], db);
    expect(found.map((r) => r.id).sort()).toEqual([a!.id, b!.id].sort());
    expect(await reasonsByIds([], db)).toEqual([]);
    expect(await reasonsByIds(['nope'], db)).toEqual([]);
  });
});
