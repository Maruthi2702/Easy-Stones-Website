import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import type { Db } from '../db/copy/plan.ts';
import { createJobsHandler, invokeSelf } from './jobs.ts';
import type { ServerJobs } from '../jobs/registry.ts';

const quiet = { log: () => {}, warn: () => {}, error: () => {} };

describe('the jobs function', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  const jobs = (runHoldExpiry = vi.fn(async () => {})): ServerJobs => ({ reconcileFreight: async () => {}, runHoldExpiry, permitsWritesPaused: () => false, io: { emit: () => true }, permitSync: {} as ServerJobs['permitSync'] });

  it('loads its settings once, runs the named job and sends live updates before it ends', async () => {
    const loadSecrets = vi.fn(async () => {}); const flush = vi.fn(async () => {}); const run = vi.fn(async () => {});
    const h = createJobsHandler({ loadSecrets, loadServerJobs: async () => jobs(run), flush, db, log: quiet, invoker: () => async () => {} });
    const a = await h({ job: 'hold-expiry' }, { awsRequestId: 'r1' });
    const b = await h({ job: 'hold-expiry' }, { awsRequestId: 'r2' });
    expect(a).toMatchObject({ ok: true, job: 'hold-expiry' }); expect(b.ok).toBe(true);
    expect(run).toHaveBeenCalledTimes(2); expect(loadSecrets).toHaveBeenCalledOnce(); expect(flush).toHaveBeenCalledTimes(2);
  });
  it('flushes even when the job is refused', async () => {
    const flush = vi.fn(async () => {});
    const h = createJobsHandler({ loadSecrets: async () => {}, loadServerJobs: async () => jobs(), flush, db, log: quiet, invoker: () => async () => {} });
    await expect(h({ job: 'nope' }, {})).rejects.toThrow('Unknown job');
    expect(flush).toHaveBeenCalledOnce();
  });
  it('tries the settings again after a failed load', async () => {
    const loadSecrets = vi.fn().mockRejectedValueOnce(new Error('secrets down')).mockResolvedValue(undefined);
    const h = createJobsHandler({ loadSecrets, loadServerJobs: async () => jobs(), flush: async () => {}, db, log: quiet, invoker: () => async () => {} });
    await expect(h({ job: 'hold-expiry' }, {})).rejects.toThrow('secrets down');
    expect((await h({ job: 'hold-expiry' }, {})).ok).toBe(true);
  });
  it('starts another job as an asynchronous invoke of itself, without waiting for it', async () => {
    const send = vi.fn(async () => ({}));
    await invokeSelf('arn:aws:lambda:us-east-2:1:function:jobs', { send } as never)('permit-source', { source: 'whatcom' });
    const cmd = (send.mock.calls[0] as unknown as [{ input: { FunctionName: string; InvocationType: string; Payload: Buffer } }])[0].input;
    expect(cmd.FunctionName).toBe('arn:aws:lambda:us-east-2:1:function:jobs');
    expect(cmd.InvocationType).toBe('Event');
    expect(JSON.parse(cmd.Payload.toString())).toEqual({ job: 'permit-source', payload: { source: 'whatcom' } });
  });
});
