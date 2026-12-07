/**
 * With Inventory and Holds both on Postgres, an inventory unit of work never starts a MongoDB session
 * (a Lambda has no route to Atlas) and still counts one revision per write.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { inInventorySnapshot, inInventoryTransaction, inventoryRevision, noMongoSession } from './inventoryTransaction.ts';

let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
}, 60_000);
afterAll(async () => { useAppDbForTests(null); await client.close(); });
afterEach(() => { delete process.env.DB_INVENTORY; delete process.env.DB_HOLDS; vi.restoreAllMocks(); });

describe('inventory units of work without MongoDB', () => {
  it('skips Mongo only when Inventory and Holds are both on Postgres', () => {
    expect(noMongoSession()).toBe(false);
    process.env.DB_INVENTORY = 'postgres';
    expect(noMongoSession()).toBe(false);
    process.env.DB_HOLDS = 'postgres';
    expect(noMongoSession()).toBe(true);
  });

  it('runs a write with no Mongo session and counts one revision', async () => {
    process.env.DB_INVENTORY = 'postgres'; process.env.DB_HOLDS = 'postgres';
    const start = vi.spyOn(mongoose, 'startSession');
    const before = await inventoryRevision();
    const answer = await inInventoryTransaction(async () => 'done');
    expect(answer).toBe('done');
    expect(await inventoryRevision()).toBe(before + 1);
    expect(start).not.toHaveBeenCalled();
  });

  it('counts nothing when the work fails', async () => {
    process.env.DB_INVENTORY = 'postgres'; process.env.DB_HOLDS = 'postgres';
    const before = await inventoryRevision();
    await expect(inInventoryTransaction(async () => { throw new Error('nope'); })).rejects.toThrow('nope');
    expect(await inventoryRevision()).toBe(before);
  });

  it('reads a snapshot with no Mongo session and no revision change', async () => {
    process.env.DB_INVENTORY = 'postgres'; process.env.DB_HOLDS = 'postgres';
    const start = vi.spyOn(mongoose, 'startSession');
    const before = await inventoryRevision();
    expect(await inInventorySnapshot(async () => 42)).toBe(42);
    expect(await inventoryRevision()).toBe(before);
    expect(start).not.toHaveBeenCalled();
  });
});
