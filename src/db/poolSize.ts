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
