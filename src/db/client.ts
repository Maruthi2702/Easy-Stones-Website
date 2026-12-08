/**
 * Open a Postgres database with Drizzle and bring its tables up to date.
 *
 * `DATABASE_URL` is a postgres:// URL; RDS from Render adds `?auth=iam`
 * (rdsConnection.ts: IAM tokens, verified TLS). `pglite:<folder>` (or
 * `pglite:memory`) opens PGlite — Postgres running inside Node, no server —
 * for tests and a local dry run of the copy; PGlite is a dev dependency only.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema/index.ts';
import type { Db } from './copy/plan.ts';
import { iamPoolConfig, iamTargetFrom } from './rdsConnection.ts';
import { currentTiming, noteConnect, noteQuery } from '../server/requestTiming.ts';

export const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');

export interface OpenDb {
  db: Db;
  close: () => Promise<void>;
}

type PoolLike = {
  query: (...args: unknown[]) => unknown;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
};
type ClientLike = { query: (...args: unknown[]) => unknown };

const isPromise = (v: unknown): v is Promise<unknown> => !!v && typeof (v as Promise<unknown>).then === 'function';

/** Wraps `target.query` so every query that returns a promise is timed into the request it ran for. */
function timeQueries(target: ClientLike): void {
  const original = target.query;
  target.query = function timedQuery(this: unknown, ...args: unknown[]) {
    const timing = currentTiming();
    const began = performance.now();
    const out = original.apply(this, args);
    // A query given a callback (pg-pool's own pool.query does that) returns nothing to wait on: the pool's wrapper times it.
    if (timing && isPromise(out)) {
      const done = () => noteQuery(performance.now() - began, timing);
      out.then(done, done);
    }
    return out;
  };
}

/**
 * What every request on this pool reports (src/server/requestTiming.ts): its queries and their time, and
 * when it had to open a new connection. And an error on an idle connection (the database restarted, the
 * network dropped it) is logged, not thrown: with no listener Node ends the whole process over it.
 */
export function instrumentPool(pool: PoolLike, log: Pick<Console, 'warn'> = console): void {
  timeQueries(pool);
  pool.on('connect', (client) => {
    noteConnect();
    timeQueries(client as ClientLike);
  });
  pool.on('error', (err) => {
    log.warn('[db] an idle Postgres connection failed and was dropped:', (err as Error)?.message || err);
  });
}

/**
 * `max`: connections in the pool (2 for scripts; the server asks for more, src/db/appDb.ts).
 * `idleTimeoutMillis` / `keepAlive`: poolTuning in poolSize.ts (the server passes them; scripts don't).
 */
export async function openDb(url: string, { max = 2, idleTimeoutMillis, keepAlive }: { max?: number; idleTimeoutMillis?: number; keepAlive?: boolean } = {}): Promise<OpenDb> {
  if (url.startsWith('pglite:')) {
    const where = url.slice('pglite:'.length);
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const client = new PGlite(where === 'memory' ? undefined : where);
    return { db: drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db, close: () => client.close() };
  }
  const { default: pg } = await import('pg');
  const { drizzle } = await import('drizzle-orm/node-postgres');
  // RDS from Render: `?auth=iam` signs IAM tokens and verifies TLS (rdsConnection.ts).
  // Any other URL goes to pg as written (sslmode in the URL).
  const target = iamTargetFrom(url, process.env.AWS_REGION);
  const tuning = { max, ...(idleTimeoutMillis !== undefined && { idleTimeoutMillis }), ...(keepAlive !== undefined && { keepAlive }) };
  const pool = target ? new pg.Pool({ ...(await iamPoolConfig(target)), ...tuning }) : new pg.Pool({ connectionString: url, ...tuning });
  instrumentPool(pool as unknown as PoolLike);
  return { db: drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db, close: () => pool.end() };
}

/**
 * Apply drizzle/ migrations not yet run on this database. `migrationsFolder` is for a
 * bundle (the copy Lambda ships drizzle/ beside its code).
 */
export async function migrateDb(db: Db, url: string, migrationsFolder = MIGRATIONS): Promise<void> {
  if (url.startsWith('pglite:')) {
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    await migrate(db as never, { migrationsFolder });
  } else {
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    await migrate(db as never, { migrationsFolder });
  }
}
