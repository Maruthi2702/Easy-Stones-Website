// The Reports to change log on an in-memory Postgres: a change is a row, a non-change writes nothing, newest first, capped.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { LOG_LIMIT, recordReportsToChange, reportsToChangesFor } from './index.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const ana = hex(1), ben = hex(2), cara = hex(3), admin = hex(9);

describe('reports to change log', () => {
  let client: PGlite, db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('keeps each change with who made it, newest first', async () => {
    await recordReportsToChange({ userId: ana, fromId: '', fromName: '', toId: ben, toName: 'Ben', byId: admin, byName: 'Admin', at: new Date('2026-12-20T10:00:00Z') }, db);
    await recordReportsToChange({ userId: ana, fromId: ben, fromName: 'Ben', toId: cara, toName: 'Cara', byId: admin, byName: 'Admin', at: new Date('2026-12-22T10:00:00Z') }, db);
    const log = await reportsToChangesFor(ana, db);
    expect(log.map((c) => [c.fromName, c.toName])).toEqual([['Ben', 'Cara'], ['', 'Ben']]);
    expect(log[0]).toMatchObject({ userId: ana, byId: admin, byName: 'Admin' });
    expect(log[0].id).toMatch(/^[0-9a-f]{24}$/);
  });

  it('writes nothing when nothing changed, and keeps other people’s logs apart', async () => {
    expect(await recordReportsToChange({ userId: ben, fromId: cara, fromName: 'Cara', toId: cara, toName: 'Cara', byId: admin, byName: 'Admin' }, db)).toBeNull();
    expect(await reportsToChangesFor(ben, db)).toEqual([]);
    expect(await reportsToChangesFor('', db)).toEqual([]);
  });

  it('refuses a change with no person, and cuts over-long names', async () => {
    await expect(recordReportsToChange({ userId: '', fromId: '', fromName: '', toId: ben, toName: 'Ben', byId: '', byName: '' }, db)).rejects.toThrow(/userId/);
    const row = await recordReportsToChange({ userId: cara, fromId: '', fromName: '', toId: ben, toName: 'B'.repeat(500), byId: admin, byName: 'Admin' }, db);
    expect(row!.toName).toHaveLength(200);
  });

  it('answers at most LOG_LIMIT entries', async () => {
    const who = hex(7);
    for (let i = 0; i < LOG_LIMIT + 3; i++) {
      await recordReportsToChange({ userId: who, fromId: i % 2 ? ben : '', fromName: '', toId: i % 2 ? '' : ben, toName: '', byId: admin, byName: 'Admin', at: new Date(Date.UTC(2026, 0, 1, 0, i)) }, db);
    }
    expect(await reportsToChangesFor(who, db)).toHaveLength(LOG_LIMIT);
    expect(await reportsToChangesFor(who, db, 2)).toHaveLength(2);
  });
});
