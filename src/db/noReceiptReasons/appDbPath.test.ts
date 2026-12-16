// The reasons list through the app's own connection (what the server does — no `db` passed): the same answers as with a handed-in one.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import { useAppDbForTests } from '../appDb.ts';
import type { Db } from '../copy/plan.ts';
import { addReason, changeReason, listReasons, reasonsByIds, reorderReasons } from './index.ts';

let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
}, 60_000);
afterAll(async () => { useAppDbForTests(null); await client?.close(); });

describe('No-receipt reasons through the app connection', () => {
  it('lists, adds, changes, reorders and looks up without being handed a connection', async () => {
    const seeded = await listReasons();
    expect(seeded.length).toBeGreaterThan(0);
    const added = await addReason({ label: 'Gift card', needsDetail: false, updatedBy: 'Accounting' });
    expect(added.order).toBe(seeded.length);
    const changed = await changeReason(added.id, { label: 'Gift cards', needsDetail: true, active: false, updatedBy: 'Accounting' });
    expect(changed).toMatchObject({ label: 'Gift cards', needsDetail: true, active: false });
    expect(await changeReason('nope', { label: 'x', needsDetail: false, updatedBy: 'x' })).toBeNull();
    const reversed = (await listReasons()).map((r) => r.id).reverse();
    await reorderReasons(reversed);
    expect((await listReasons()).map((r) => r.id)).toEqual(reversed);
    expect((await reasonsByIds([added.id])).map((r) => r.id)).toEqual([added.id]);
    expect(await reasonsByIds(['nope'])).toEqual([]);
  });
});
