/**
 * What a Lambda needs before it may answer: Postgres, and nothing else.
 *
 * Render still connects MongoDB (the last bits of the old database, retired after
 * 2027-01-01). A Lambda in the VPC has no route to Atlas, so it never connects there:
 * with no `MONGO_URI` the function runs Postgres-only, and a model call that still
 * reaches for Mongo fails at once instead of hanging for ten seconds. Setting
 * `MONGO_URI` on a Lambda (a transitional run) keeps the old behaviour.
 *
 *   mongoWanted(env)             whether to connect MongoDB at all
 *   postgresOnlyProblems(env)    why a Postgres-only function can't start (empty = fine)
 *   connectionsPerInstance(env)  the pool size: 3 per Lambda instance (see src/db/poolSize.ts), Render's 10 elsewhere
 */
import { areaOn } from '../db/appDb.ts';
import type { DbArea } from '../db/appDb.ts';

/** Every area the app has a Postgres data layer for (appDb.ts's list). */
export const ALL_AREAS: readonly DbArea[] = [
  'customers', 'deliveries', 'payments', 'checkin', 'daily_reports', 'card_receipts', 'lost_sales', 'inventory_transit',
  'purchasing', 'inventory', 'holds', 'fuelman', 'accounting', 'suppliers', 'settings', 'staff', 'types', 'small', 'permits'
];

/** MongoDB is connected only when a URI is given (and not switched off with 'off'). */
export function mongoWanted(env: NodeJS.ProcessEnv = process.env): boolean {
  const uri = String(env.MONGO_URI ?? '').trim();
  return uri !== '' && uri.toLowerCase() !== 'off';
}

/** Messages for everything that stops a Postgres-only function from being trusted with traffic. */
export function postgresOnlyProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if (!String(env.DATABASE_URL ?? '').trim()) problems.push('DATABASE_URL is not set');
  const onMongo = ALL_AREAS.filter((a) => areaOn(a) !== 'postgres');
  if (onMongo.length) problems.push(`these areas are not on Postgres (DB_<AREA>=postgres): ${onMongo.join(', ')}`);
  return problems;
}

export { connectionsPerInstance } from '../db/poolSize.ts';
