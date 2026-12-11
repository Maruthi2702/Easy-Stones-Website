import { describe, expect, it, vi } from 'vitest';
import { loadServer, startDatabaseEarly } from './handler.ts';

describe('startDatabaseEarly', () => {
  it('pings Postgres for a Postgres-only function', async () => {
    const ping = vi.fn(async () => {});
    await startDatabaseEarly({ DATABASE_URL: 'postgres://x' } as NodeJS.ProcessEnv, ping);
    expect(ping).toHaveBeenCalledTimes(1);
  });
  it('does nothing when MongoDB is wanted or there is no DATABASE_URL', () => {
    const ping = vi.fn(async () => {});
    expect(startDatabaseEarly({ DATABASE_URL: 'postgres://x', MONGO_URI: 'mongodb://m' } as NodeJS.ProcessEnv, ping)).toBeNull();
    expect(startDatabaseEarly({} as NodeJS.ProcessEnv, ping)).toBeNull();
    expect(ping).not.toHaveBeenCalled();
  });
  it('never throws when the ping fails (the readiness check meets it again)', async () => {
    await expect(startDatabaseEarly({ DATABASE_URL: 'postgres://x' } as NodeJS.ProcessEnv, async () => { throw new Error('down'); })).resolves.toBeUndefined();
  });
});

describe('loadServer', () => {
  it('starts the database before server.ts has finished loading, and returns the app and its readiness check', async () => {
    const order: string[] = [];
    const ready = async () => 'ready';
    const out = await loadServer({
      early: () => { order.push('database started'); return null; },
      importApp: async () => { order.push('import begins'); await new Promise((r) => setTimeout(r, 5)); order.push('import done'); return { app: { x: 1 }, databaseReady: ready }; }
    });
    expect(order).toEqual(['database started', 'import begins', 'import done']);
    expect(out.ready).toBe(ready);
    expect(out.app).toEqual({ x: 1 });
  });
});
