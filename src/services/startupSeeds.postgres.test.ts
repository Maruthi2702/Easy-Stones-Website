/**
 * The start-up seeds on Postgres alone (PGlite, every area switched, no MongoDB): the whole run must work as a
 * Lambda would run it, make the standard roles once, and find nothing to do the second time.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { ALL_AREAS } from '../lambda/boot.ts';
import { applyMigrations, journalTags, migrationStatus } from './pgMigrations.ts';
import { runStartupJob } from './startupJob.ts';
import { runStartupSeeds } from './startupSeeds.ts';
import * as staffData from '../db/staff/index.ts';

let client: PGlite;
let db: Db;
const quiet = { log: () => {}, error: () => {} };

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  useAppDbForTests(db);
  Object.assign(process.env, { DATABASE_URL: 'pglite:memory' });
  for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
  delete process.env.MONGO_URI;
}, 120000);
afterAll(async () => { useAppDbForTests(null); await client.close(); });

describe('database migrations', () => {
  it('count what is pending, run it, and then have nothing pending', async () => {
    const tags = journalTags();
    expect(tags.length).toBeGreaterThan(40);
    const before = await migrationStatus(db);
    expect(before).toMatchObject({ applied: 0, total: tags.length });
    expect(before.pending).toEqual(tags);
    expect(await applyMigrations(db, 'pglite:memory')).toEqual(tags);
    expect(await migrationStatus(db)).toEqual({ applied: tags.length, total: tags.length, pending: [] });
    expect(await applyMigrations(db, 'pglite:memory')).toEqual([]); // twice is harmless
  }, 120000);
});

describe('the seeds, with no MongoDB', () => {
  it('make the standard roles and the type lists, and a second run changes nothing and has no problems', async () => {
    const first = await runStartupSeeds({ log: quiet, mongoReady: false });
    expect(first.problems).toEqual([]);
    expect(first.changes.some((c) => /Seeded standard role: admin/.test(c))).toBe(true);
    const roles = (await staffData.rolesList()).map((r) => String(r.name));
    expect(roles).toEqual(expect.arrayContaining(['admin', 'director', 'manager', 'sales_rep', 'csr', 'driver', 'kiosk']));
    const admin = await staffData.roleByName('admin');
    expect(admin?.permissions).toEqual(expect.arrayContaining(['manage_users', 'view_team_goals', 'use_voice_assistant']));

    const second = await runStartupSeeds({ log: quiet, mongoReady: false });
    expect(second.problems).toEqual([]);
    expect(second.changes.filter((c) => /Seeded|Granted|started the list|seeded/i.test(c))).toEqual([]);
  }, 120000);

  it('never overwrites a role an admin changed, and gives a new grant only once', async () => {
    const admin = await staffData.roleDocFor({ name: 'director' });
    admin!.permissions = admin!.permissions.filter((p: string) => p !== 'view_team_goals');
    await admin!.save();
    const again = await runStartupSeeds({ log: quiet, mongoReady: false });
    expect(again.problems).toEqual([]);
    expect((await staffData.roleByName('director'))?.permissions).not.toContain('view_team_goals'); // switched off stays off
  }, 60000);

  it('the job: migrations up to date, seeds ran, and a note that says so', async () => {
    const note = await runStartupJob({});
    expect(note).toMatch(/migrations up to date/);
    expect(note).toMatch(/seeds: \d+ changes?/);
  }, 60000);
});
