/**
 * Connections one server instance may hold to Postgres. Render: several requests share ten.
 * A Lambda instance takes one request at a time but needs **three**, not one: a transaction
 * holds a connection while the code inside it reads through the pool (a role check, a
 * location list), and a transaction that opens another transaction holds two — with a pool of
 * one, the first waits for the second forever. (The audit in scripts/lambda-postgres-audit.ts
 * showed it on a single-connection test database: 38 routes in Holds, Accounting, Fuel Man,
 * Purchasing and Inventory stalled the same way.) Reserved concurrency in src/lambda/modules.ts
 * keeps instances × connections inside RDS's limit. `DB_POOL_MAX` (1–20) overrides.
 */
export const LAMBDA_POOL = 3;

export function connectionsPerInstance(env: NodeJS.ProcessEnv = process.env): number {
  const given = Number(env.DB_POOL_MAX);
  if (Number.isInteger(given) && given >= 1 && given <= 20) return given;
  return env.RUNTIME === 'lambda' ? LAMBDA_POOL : 10;
}

/**
 * How long an unused connection stays open before the pool closes it.
 *
 * pg's own default is 10 seconds. On Render that's fine (requests keep the pool busy). On a Lambda it
 * meant nearly every request after a short pause opened a new connection — TLS plus an IAM sign-in —
 * and the warm instances kept for working hours lost the connection their start-up opened long before
 * their first request. Four minutes keeps a connection across ordinary pauses while staying under the
 * ~350 seconds after which AWS's networking may drop an idle connection without telling either end;
 * a Lambda frozen longer than that has its idle timers fire as it thaws, so the pool opens a fresh one
 * instead of writing to a dead socket. `DB_POOL_IDLE_MS` (1000–300000) overrides.
 */
export const LAMBDA_IDLE_MS = 240_000;

export type PoolTuning = { max: number; idleTimeoutMillis?: number; keepAlive?: boolean };

/** The pool settings for this process: size always; on a Lambda, the idle time and TCP keep-alive too. */
export function poolTuning(env: NodeJS.ProcessEnv = process.env): PoolTuning {
  const max = connectionsPerInstance(env);
  const givenIdle = Number(env.DB_POOL_IDLE_MS);
  const idle = Number.isInteger(givenIdle) && givenIdle >= 1000 && givenIdle <= 300_000 ? givenIdle : undefined;
  if (env.RUNTIME !== 'lambda') return idle === undefined ? { max } : { max, idleTimeoutMillis: idle };
  return { max, idleTimeoutMillis: idle ?? LAMBDA_IDLE_MS, keepAlive: true };
}
