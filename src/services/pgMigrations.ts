/**
 * Which of drizzle/'s migrations the database has run, and running the rest — for the Lambda `startup-seeds`
 * job (src/services/startupJob.ts), the same thing `npm run pg:migrate` does by hand on Render.
 * The migrator remembers what it applied in drizzle.__drizzle_migrations, so running it twice is harmless.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { MIGRATIONS, migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';

export type MigrationStatus = { applied: number; total: number; pending: string[] };

/** The journal's migration names, oldest first. */
export function journalTags(folder = MIGRATIONS): string[] {
  const journal = JSON.parse(fs.readFileSync(path.join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  return journal.entries.map((e) => e.tag);
}

export async function migrationStatus(db: Db, folder = MIGRATIONS): Promise<MigrationStatus> {
  const tags = journalTags(folder);
  let applied = 0;
  try {
    const r = await db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
    applied = Number((r as unknown as { rows: { n: number }[] }).rows[0].n);
  } catch { applied = 0; } // no table yet: nothing has run
  return { applied, total: tags.length, pending: tags.slice(applied) };
}

/** Runs what is pending; answers the names it ran. */
export async function applyMigrations(db: Db, url: string, folder = MIGRATIONS): Promise<string[]> {
  const before = await migrationStatus(db, folder);
  if (before.pending.length) await migrateDb(db, url, folder);
  return before.pending;
}
