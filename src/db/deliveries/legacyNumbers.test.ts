/**
 * Migration 0058 on a database that already holds tickets sharing a number (what live has): all but
 * the newest of each group are marked legacy so the unique indexes can be built, and a later save of
 * a marked ticket keeps the mark. Runs the migration file's own statements.
 */
import fs from 'node:fs';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { openDb, migrateDb } from '../client.ts';
import { useAppDbForTests } from '../appDb.ts';
import { updateDelivery, createDelivery, NumberTakenError } from './index.ts';
import type { Db } from '../copy/plan.ts';

const LOC = '0000000000000000000000a1';
const hex = (n: number) => n.toString(16).padStart(24, '0');
let db: Db;
let close: () => Promise<void>;
let prior: string | undefined;

const insert = (n: number, ticket: string, over: { so?: string; inv?: string; type?: string; status?: string; day?: string } = {}) =>
  db.execute(sql`insert into deliveries (id, ticket_id, customer_name, location_id, so_number, invoice_number, delivery_type, status, day, truck_key)
    values (${hex(n)}, ${ticket}, 'C', ${LOC}, ${over.so ?? ''}, ${over.inv ?? ''}, ${over.type ?? 'jobsite'}, ${over.status ?? 'scheduled'}, ${over.day ?? '2026-11-01'}, 'drv_a')`);
const legacyOf = async () => Object.fromEntries(((await db.execute(sql`select ticket_id, number_legacy from deliveries order by ticket_id`)) as unknown as { rows: { ticket_id: string; number_legacy: boolean }[] }).rows.map(r => [r.ticket_id, r.number_legacy]));

beforeAll(async () => {
  prior = process.env.DB_DELIVERIES; process.env.DB_DELIVERIES = 'postgres';
  const opened = await openDb('pglite:memory');
  db = opened.db; close = opened.close;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  // the state before the migration: no indexes, nothing marked
  await db.execute(sql`drop index deliveries_live_number_key`);
  await db.execute(sql`drop index deliveries_live_invoice_key`);
  await db.execute(sql`insert into locations (id, name) values (${LOC}, 'Seattle')`);
  // an order on three days (newest = c), a twin pair spelled differently, a transfer pair, an invoice-only pair
  await insert(1, 'a', { so: '100' }); await insert(2, 'b', { so: '100' }); await insert(3, 'c', { so: '100' });
  await insert(4, 'd', { so: 'SO-7' }); await insert(5, 'e', { so: ' so-7 ' });
  await insert(6, 'f', { so: 'TRF-1', type: 'transfer' }); await insert(7, 'g', { so: 'TRF-1', type: 'transfer' });
  await insert(8, 'h', { inv: 'INV-5' }); await insert(9, 'i', { inv: 'inv-5' });
  // never a group: alone, split with a suffix, cancelled, no number, a placeholder twice, same text as a transfer but an order
  await insert(10, 'j', { so: '200' }); await insert(11, 'k', { so: '300' }); await insert(12, 'l', { so: '300/2' });
  await insert(13, 'm', { so: '400' }); await insert(14, 'n', { so: '400', status: 'cancelled' });
  await insert(15, 'o'); await insert(16, 'p'); await insert(17, 'q', { so: 'TBD' }); await insert(18, 'r', { so: 'tbd' });
  await insert(19, 's', { so: 'TRF-1' });
  // a return reusing its order's number is not a duplicate (owner, 2026-12-21): by SO and by invoice
  await insert(20, 't', { so: '100', type: 'return' }); await insert(21, 'u', { inv: 'INV-5', type: 'return' });
  // run the migration's own statements (columns already exist, so IF NOT EXISTS must be harmless)
  const file = fs.readFileSync('drizzle/0058_delivery_live_number.sql', 'utf8');
  for (const statement of file.split('--> statement-breakpoint')) await db.execute(sql.raw(statement));
});
afterAll(async () => { useAppDbForTests(null); await close(); if (prior === undefined) delete process.env.DB_DELIVERIES; else process.env.DB_DELIVERIES = prior; });

describe('migration 0058 on tickets that already share a number', () => {
  it('marks all but the newest of each group, and nothing else', async () => {
    expect(await legacyOf()).toEqual({
      a: true, b: true, c: false,           // one order on three days
      d: true, e: false,                    // same number, spelled differently
      f: true, g: false,                    // a transfer number
      h: true, i: false,                    // invoice number with no SO
      j: false, k: false, l: false, m: false, n: false, o: false, p: false, q: false, r: false, s: false,
      t: false, u: false                    // returns beside their orders
    });
  });

  it('built both indexes', async () => {
    const r = (await db.execute(sql`select indexname from pg_indexes where indexname like 'deliveries_live%' order by 1`)) as unknown as { rows: { indexname: string }[] };
    expect(r.rows.map(x => x.indexname)).toEqual(['deliveries_live_invoice_key', 'deliveries_live_number_key']);
  });

  it('lets a return sit beside its order but refuses a second live return', async () => {
    await expect(createDelivery({ id: 'ret2', customerName: 'N', location: 'Seattle', truckId: '', soNumber: '100', date: '2026-12-01', deliveryType: 'return', status: 'scheduled' }))
      .rejects.toBeInstanceOf(NumberTakenError);
    await expect(createDelivery({ id: 'ret3', customerName: 'N', location: 'Seattle', truckId: '', soNumber: '200', date: '2026-12-01', deliveryType: 'return', status: 'scheduled' }))
      .resolves.not.toThrow();
  });

  it('still refuses a new ticket on an old number (the newest of the group holds it)', async () => {
    await expect(createDelivery({ id: 'new1', customerName: 'N', location: 'Seattle', truckId: 'drv_a', soNumber: '100', date: '2026-12-01', deliveryType: 'jobsite', status: 'scheduled' }))
      .rejects.toBeInstanceOf(NumberTakenError);
  });

  it('keeps the mark when a marked ticket is saved again', async () => {
    await updateDelivery({ id: 'a' }, { notes: 'edited' });
    expect((await legacyOf()).a).toBe(true);
  });
});
