import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySecretEnv, isKeptEnv, loadAppSecret } from './secrets.ts';

const quiet = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('the app secret into the environment', () => {
  it('sets strings, numbers and booleans as strings, and returns the names it set', () => {
    const env: NodeJS.ProcessEnv = {};
    const names = applySecretEnv(JSON.stringify({ JWT_SECRET: 'abc', PORT: 8080, DEBUG: false }), env, quiet());
    expect(env).toEqual({ JWT_SECRET: 'abc', PORT: '8080', DEBUG: 'false' });
    expect(names).toEqual(['JWT_SECRET', 'PORT', 'DEBUG']);
  });

  it('skips objects, arrays and null (an environment variable is text)', () => {
    const env: NodeJS.ProcessEnv = {};
    applySecretEnv(JSON.stringify({ A: { b: 1 }, B: [1], C: null, D: 'ok' }), env, quiet());
    expect(env).toEqual({ D: 'ok' });
  });

  it('never replaces what Lambda or the function\'s own configuration set, and says so', () => {
    const env: NodeJS.ProcessEnv = { RUNTIME: 'lambda', MODULE: 'ops', AWS_REGION: 'us-east-2' };
    const log = quiet();
    const names = applySecretEnv(JSON.stringify({ RUNTIME: 'render', MODULE: 'auth', AWS_REGION: 'eu-west-1', AWS_SECRET_ACCESS_KEY: 'x', _HANDLER: 'y', DATABASE_URL: 'postgres://db' }), env, log);
    expect(env).toEqual({ RUNTIME: 'lambda', MODULE: 'ops', AWS_REGION: 'us-east-2', DATABASE_URL: 'postgres://db' });
    expect(names).toEqual(['DATABASE_URL']);
    expect(log.warn).toHaveBeenCalledTimes(5);
  });

  it('knows which names are Lambda\'s own', () => {
    for (const name of ['RUNTIME', 'MODULE', 'APP_SECRET_ARN', 'PATH', 'TZ', 'NODE_OPTIONS', 'LAMBDA_TASK_ROOT', 'AWS_LAMBDA_FUNCTION_NAME', '_X_AMZN_TRACE_ID']) expect(isKeptEnv(name), name).toBe(true);
    for (const name of ['DATABASE_URL', 'JWT_SECRET', 'FORWARD_SECRET', 'FILE_STORE', 'ANTHROPIC_API_KEY']) expect(isKeptEnv(name), name).toBe(false);
  });

  it('refuses a secret that is not a JSON object, so a bad paste fails the cold start instead of half-configuring it', () => {
    for (const bad of ['[]', '"text"', 'null', '42']) expect(() => applySecretEnv(bad, {}, quiet()), bad).toThrow(/not a JSON object/);
    expect(() => applySecretEnv('{not json', {}, quiet())).toThrow();
  });
});

describe('loading the secret', () => {
  const saved = process.env.APP_SECRET_ARN;
  afterEach(() => { if (saved === undefined) delete process.env.APP_SECRET_ARN; else process.env.APP_SECRET_ARN = saved; });

  it('uses the environment as it is when there is no ARN (a local run)', async () => {
    delete process.env.APP_SECRET_ARN;
    const log = quiet();
    await loadAppSecret(log);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('APP_SECRET_ARN not set'));
  });
});
