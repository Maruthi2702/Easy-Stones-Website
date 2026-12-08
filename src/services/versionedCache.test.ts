import { describe, expect, it, vi } from 'vitest';
import { createVersionedCache } from './versionedCache.ts';
import { timeRequest } from '../server/requestTiming.ts';

function setup() {
  const versions = new Map<string, number>([['customers', 0], ['users', 0], ['products', 0]]);
  const readVersions = vi.fn(async () => new Map(versions));
  let clock = 0;
  const log = { warn: vi.fn() };
  const cache = createVersionedCache({ readVersions, now: () => clock, log });
  return { cache, versions, readVersions, log, tick: (ms: number) => { clock += ms; } };
}

describe('the versioned cache', () => {
  it('keeps a list until its version moves', async () => {
    const { cache, versions } = setup();
    const load = vi.fn(async () => ['a']);
    expect(await cache.read('customerDropdown', 'customers', 600_000, load)).toEqual(['a']);
    expect(await cache.read('customerDropdown', 'customers', 600_000, load)).toEqual(['a']);
    expect(load).toHaveBeenCalledTimes(1);

    versions.set('users', 4); // another list's write changes nothing here
    await cache.read('customerDropdown', 'customers', 600_000, load);
    expect(load).toHaveBeenCalledTimes(1);

    versions.set('customers', 1); // a customer saved on any instance or on Render
    await cache.read('customerDropdown', 'customers', 600_000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('reads the list again once its copy is older than allowed', async () => {
    const { cache, tick } = setup();
    const load = vi.fn(async () => ['x']);
    await cache.read('staffDirectory', 'users', 60_000, load);
    tick(59_999);
    await cache.read('staffDirectory', 'users', 60_000, load);
    tick(1);
    await cache.read('staffDirectory', 'users', 60_000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks for the versions once per request, however many lists it reads', async () => {
    const { cache, readVersions } = setup();
    await timeRequest(async () => {
      await cache.read('salesreps', 'users', 600_000, async () => 1);
      await cache.read('staffDirectory', 'users', 60_000, async () => 2);
      await cache.read('products', 'products', 600_000, async () => 3);
    }).result;
    expect(readVersions).toHaveBeenCalledTimes(1);
    await timeRequest(() => cache.read('products', 'products', 600_000, async () => 3)).result;
    expect(readVersions).toHaveBeenCalledTimes(2);
  });

  it('reads fresh and keeps nothing while the versions are unreadable (before the migration)', async () => {
    const { cache, readVersions, log } = setup();
    readVersions.mockRejectedValue(new Error('relation "cache_versions" does not exist'));
    const load = vi.fn(async () => ['fresh']);
    await cache.read('customerMap', 'customers', 600_000, load);
    await cache.read('customerMap', 'customers', 600_000, load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('never keeps a list whose load failed', async () => {
    const { cache } = setup();
    await expect(cache.read('products', 'products', 600_000, async () => { throw new Error('db down'); })).rejects.toThrow('db down');
    expect(await cache.read('products', 'products', 600_000, async () => ['ok'])).toEqual(['ok']);
  });
});
