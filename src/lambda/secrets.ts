/**
 * The app's settings from Secrets Manager into process.env. Its own file so a function that never
 * loads server.ts (the WebSocket one) can read the secret without bundling the whole server.
 */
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
