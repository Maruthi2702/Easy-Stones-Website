/**
 * Versions of the shared lists servers keep in memory (src/db/schema/lambdaRuntime.ts, `cache_versions`;
 * src/services/versionedCache.ts). A write bumps its list's version; a reader compares it with the
 * version its copy was built under. A list nobody has bumped yet is version 0.
 */
import { inArray, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { cacheVersions } from '../schema/lambdaRuntime.ts';

/** The current version of each named list (0 for one never bumped). One small query. */
export async function readCacheVersions(names: readonly string[], db?: Db): Promise<Map<string, number>> {
  const d = db ?? await appDb();
  const out = new Map<string, number>(names.map((n) => [n, 0]));
  if (!names.length) return out;
  const rows = await d.select({ name: cacheVersions.name, version: cacheVersions.version })
    .from(cacheVersions).where(inArray(cacheVersions.name, [...names]));
  for (const r of rows) out.set(r.name, Number(r.version));
  return out;
}

/** Adds one to each named list's version (creating its row the first time). */
export async function bumpCacheVersions(names: readonly string[], db?: Db): Promise<void> {
  if (!names.length) return;
  const d = db ?? await appDb();
  const now = new Date();
  await d.insert(cacheVersions)
    .values([...new Set(names)].map((name) => ({ name, version: 1, changedAt: now })))
    .onConflictDoUpdate({ target: cacheVersions.name, set: { version: sql`${cacheVersions.version} + 1`, changedAt: now } });
}
