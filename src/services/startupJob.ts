/**
 * The `startup-seeds` job (src/jobs/registry.ts): what Render does at every start, as one run you ask for —
 * after a deploy, from `node scripts/lambda-seeds.ts`.
 *
 *   1. database migrations: `migrations: 'apply'` runs the pending ones (drizzle/, what `npm run pg:migrate -- --apply`
 *      does); the default only checks and REFUSES to seed while any are pending, because a seed against an old
 *      schema half-works; `'skip'` ignores them.
 *   2. the seeds and one-time migrations (src/services/startupSeeds.ts).
 *
 * A step that failed makes the whole run fail (job_leases keeps the note; the CLI exits 1), after the others have run.
 */
import mongoose from 'mongoose';
import { appDb } from '../db/appDb.ts';
import { applyMigrations, migrationStatus } from './pgMigrations.ts';
import { runStartupSeeds } from './startupSeeds.ts';
import type { SeedReport } from './startupSeeds.ts';
import type { MigrationStatus } from './pgMigrations.ts';

export type MigrationsMode = 'check' | 'apply' | 'skip';

export const migrationsModeOf = (payload: Record<string, unknown>): MigrationsMode => {
  const v = String(payload.migrations ?? 'check').toLowerCase();
  if (v === 'apply' || v === 'skip' || v === 'check') return v;
  throw new Error(`migrations must be check, apply or skip (got "${String(payload.migrations)}")`);
};

type Deps = {
  databaseUrl?: string;
  status?: () => Promise<MigrationStatus>;
  apply?: () => Promise<string[]>;
  seeds?: () => Promise<SeedReport>;
};

export async function runStartupJob(payload: Record<string, unknown>, deps: Deps = {}): Promise<string> {
  const mode = migrationsModeOf(payload);
  const url = deps.databaseUrl ?? process.env.DATABASE_URL ?? '';
  const parts: string[] = [];

  if (mode !== 'skip' && url) {
    const status = deps.status ?? (async () => migrationStatus(await appDb()));
    const pending = (await status()).pending;
    if (pending.length && mode === 'check') {
      throw new Error(`${pending.length} database migration${pending.length === 1 ? ' is' : 's are'} pending (${pending.join(', ')}). Run again with migrations=apply.`);
    }
    if (pending.length) {
      const ran = await (deps.apply ?? (async () => applyMigrations(await appDb(), url)))();
      parts.push(`migrated ${ran.length} (${ran.join(', ')})`);
    } else parts.push('migrations up to date');
  } else parts.push(mode === 'skip' ? 'migrations skipped' : 'no DATABASE_URL: migrations not checked');

  const report = await (deps.seeds ?? (() => runStartupSeeds({ mongoReady: mongoose.connection.readyState === 1 })))();
  parts.push(`seeds: ${report.changes.length} change${report.changes.length === 1 ? '' : 's'}`);
  if (report.problems.length) {
    throw new Error(`${parts.join('; ')}; ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'}: ${report.problems[0]}`);
  }
  return parts.join('; ');
}
