/**
 * The server on Lambda (src/lambda/README.md): the same Express app as Render,
 * behind API Gateway (HTTP API, payload 2.0), reached only through Render's
 * forwarder.
 *
 * Cold start: the app's settings come from Secrets Manager (`APP_SECRET_ARN`, a
 * JSON object) into process.env, RUNTIME=lambda, then server.ts is imported (it
 * starts nothing else in Lambda mode) and the Postgres pool makes its first
 * connection. All of that is started when this file loads, in Lambda's init phase
 * (the bottom of this file), so a provisioned instance is already warm when a
 * request arrives and an on-demand one does it with the init phase's extra CPU.
 * Each request: the forward secret is checked, the event runs through Express, and
 * the socket emits / cache busts it queued are sent to Render before the answer
 * goes back.
 */
import { secretMatches } from '../server/socketRelay.ts';
import { flushRelay } from './relay.ts';
import { capAnswerSize, jsonResult, runHttpApiEvent } from './httpApi.ts';
import type { HttpApiEvent, HttpApiResult, NodeApp } from './httpApi.ts';

type LambdaContext = { callbackWaitsForEmptyEventLoop?: boolean; awsRequestId?: string };
type Log = Pick<Console, 'log' | 'warn' | 'error'>;

// Lambda sets these (or the function's configuration does): a secret never replaces them.
const KEPT = new Set(['RUNTIME', 'MODULE', 'APP_SECRET_ARN', 'PATH', 'TZ', 'LANG', 'LD_LIBRARY_PATH', 'NODE_PATH', 'NODE_OPTIONS', 'LAMBDA_TASK_ROOT', 'LAMBDA_RUNTIME_DIR']);
export const isKeptEnv = (name: string) => KEPT.has(name) || name.startsWith('AWS_') || name.startsWith('_');

/** Merge the secret's JSON into process.env (strings and numbers only); returns the names set. */
export function applySecretEnv(secretString: string, env: NodeJS.ProcessEnv = process.env, log: Log = console): string[] {
  const parsed: unknown = JSON.parse(secretString);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The app secret is not a JSON object');
  const set: string[] = [];
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (isKeptEnv(name)) { log.warn(`[lambda] the app secret's ${name} is ignored (Lambda's own)`); continue; }
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    env[name] = String(value);
    set.push(name);
  }
  return set;
}

/** APP_SECRET_ARN → process.env. Without it (a local run), the environment is used as it is. */
export async function loadAppSecret(log: Log = console): Promise<void> {
  const arn = process.env.APP_SECRET_ARN;
  if (!arn) { log.warn('[lambda] APP_SECRET_ARN not set: using the environment as it is'); return; }
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({});
  const out = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!out.SecretString) throw new Error(`Secret ${arn} has no value — run scripts/lambda-secrets.ts`);
  const names = applySecretEnv(out.SecretString, process.env, log);
  log.log(`[lambda] ${names.length} settings loaded from the app secret`);
}

/** server.ts in Lambda mode: the app, and a promise that it's connected to MongoDB. */
export async function loadServer(): Promise<{ app: NodeApp; ready: () => Promise<unknown> }> {
  process.env.RUNTIME = 'lambda';
  const server = await import('../../server.ts');
  return { app: server.app as unknown as NodeApp, ready: server.databaseReady };
}

/**
 * Make the Postgres pool's first connection now (DATABASE_URL, with an IAM token on RDS), so the
 * first request doesn't pay for the TLS handshake and the token. Never throws: a failure is logged
 * and the first query connects as it always did.
 */
export async function warmPostgres(log: Log = console): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const [{ appDb }, { sql }] = await Promise.all([import('../db/appDb.ts'), import('drizzle-orm')]);
    await (await appDb()).execute(sql`select 1`);
  } catch (err) {
    log.warn('[lambda] could not warm the Postgres connection:', err instanceof Error ? err.message : err);
  }
}

type HandlerParts = {
  loadSecrets?: () => Promise<void>;
  loadApp?: () => Promise<{ app: NodeApp; ready: () => Promise<unknown> }>;
  warmDb?: () => Promise<void>;
  flush?: () => Promise<void>;
  log?: Log;
};

export function createHandler({ loadSecrets = () => loadAppSecret(), loadApp = loadServer, warmDb = () => warmPostgres(), flush = flushRelay, log = console }: HandlerParts = {}) {
  let secrets: Promise<void> | null = null;
  let server: Promise<{ app: NodeApp; ready: () => Promise<unknown> }> | null = null;

  /**
   * Everything the first request needs, started ahead of it: the secret, then the app (and its
   * background database connect) together with the Postgres connection. Each part is the same
   * promise the request would wait for, so doing it early costs nothing and a request that arrives
   * meanwhile shares the work. Never rejects: a failed part is tried again by the request itself.
   */
  async function warm(): Promise<void> {
    try {
      await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
      const loaded = await (server ??= loadApp());
      await Promise.all([loaded.ready(), warmDb()]);
    } catch (err) {
      log.error('[lambda] warm-up failed (the first request will try again):', err);
    }
  }

  const handler = async function handler(event: HttpApiEvent, context: LambdaContext = {}): Promise<HttpApiResult> {
    context.callbackWaitsForEmptyEventLoop = false;
    const what = `${event.requestContext?.http?.method} ${event.rawPath}`;
    try {
      await (secrets ??= loadSecrets().catch((err) => { secrets = null; throw err; }));
    } catch (err) {
      log.error('[lambda] could not load the app secret:', err);
      return jsonResult(503, { error: 'The server is starting — please try again.' });
    }

    // Only Render's forwarder knows this; API Gateway's own URL answers nothing else.
    const given = event.headers?.['x-forward-secret'];
    if (!process.env.FORWARD_SECRET || !secretMatches(given, process.env.FORWARD_SECRET)) {
      return jsonResult(403, { error: 'Forbidden' });
    }

    let app: NodeApp;
    try {
      const loaded = await (server ??= loadApp());
      await loaded.ready();
      app = loaded.app;
    } catch (err) {
      log.error(`[lambda] not ready for ${what}:`, err);
      return jsonResult(503, { error: 'The server is busy — please try again.' });
    }

    try {
      return capAnswerSize(await runHttpApiEvent(app, event), log, what);
    } catch (err) {
      log.error(`[lambda] ${what} failed:`, err);
      return jsonResult(500, { error: 'Something went wrong on the server.' });
    } finally {
      // A frozen Lambda would drop them: Render gets the live updates first.
      await flush();
    }
  };
  return Object.assign(handler, { warm });
}

export const handler = createHandler();

/**
 * Lambda's init phase has 10 s; past that it is thrown away and started again inside the first
 * request. So the warm-up gets 8 s here, and whatever is still running carries on into the request.
 */
export const INIT_BUDGET_MS = 8000;

// Warm up while the function initialises (top-level await keeps the init phase open, which is what
// makes provisioned concurrency worth having). Only in a real Lambda: RUNTIME is the function's
// own setting, so a test importing this file for createHandler starts nothing.
if (process.env.RUNTIME === 'lambda') {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([handler.warm(), new Promise<void>((resolve) => { timer = setTimeout(resolve, INIT_BUDGET_MS); })]);
  clearTimeout(timer);
}
