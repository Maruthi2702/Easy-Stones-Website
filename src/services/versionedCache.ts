/**
 * Lists every Lambda instance may keep in memory between requests, without ever serving one that is out
 * of date: the customer dropdown and map, the staff list, products.
 *
 * Render keeps these in its own memory and empties them on every write (server.ts, `memoryCache`). A Lambda
 * instance can't be told about a write another instance made, so until now it read them fresh on every
 * request. Instead, each list has a version in Postgres (`cache_versions`), and the same writes that empty
 * Render's copy add one to it (`bumpCacheVersions`). An instance keeps its copy with the version it was read
 * under and uses it only while that is still the current version — checked with one small query per request,
 * shared by every list the request reads (the request's memo, src/server/requestTiming.ts).
 *
 * If the versions can't be read (the table isn't there yet: migration 0048), every read goes to the database
 * as before and nothing is kept.
 */
import { currentTiming } from '../server/requestTiming.ts';

/** The lists, by what changes them: customer writes, staff / role writes, product writes. */
export const CACHE_LISTS = ['customers', 'users', 'products'] as const;
export type CacheList = typeof CACHE_LISTS[number];

type Entry = { data: unknown; version: number; at: number };
type Log = Pick<Console, 'warn'>;

export type VersionedCache = {
  /** `key`'s copy if it was read under `list`'s current version less than `maxAgeMs` ago; otherwise `load()`, kept. */
  read: <T>(key: string, list: CacheList, maxAgeMs: number, load: () => Promise<T>) => Promise<T>;
  /** Forget every copy (tests). */
  clear: () => void;
};

const MEMO_KEY = 'cacheVersions';

export function createVersionedCache({
  readVersions, now = Date.now, log = console
}: {
  readVersions: (names: readonly string[]) => Promise<Map<string, number>>;
  now?: () => number;
  log?: Log;
}): VersionedCache {
  const entries = new Map<string, Entry>();
  /** Loads under way, by list and version: a second request for the same thing waits for the first instead of reading it again. */
  const loading = new Map<string, Promise<unknown>>();
  let warned = false;

  /** Every list's version, read once per request (and on every call outside a request). null = can't tell. */
  function versionsNow(): Promise<Map<string, number> | null> {
    const memo = currentTiming()?.memo;
    const known = memo?.get(MEMO_KEY) as Promise<Map<string, number> | null> | undefined;
    if (known) return known;
    const read = readVersions(CACHE_LISTS).catch((err) => {
      if (!warned) log.warn('[cache] list versions unreadable — reading every list fresh:', (err as Error)?.message || err);
      warned = true;
      return null;
    });
    memo?.set(MEMO_KEY, read);
    return read;
  }

  async function read<T>(key: string, list: CacheList, maxAgeMs: number, load: () => Promise<T>): Promise<T> {
    const versions = await versionsNow();
    if (!versions) return load();
    const version = versions.get(list) ?? 0;
    const hit = entries.get(key);
    if (hit && hit.version === version && now() - hit.at < maxAgeMs) return hit.data as T;
    // The Route Planner asks for the pins and the rep counts at the same moment: one rebuild serves both.
    const flight = `${key}@${version}`;
    const running = loading.get(flight);
    if (running) return running as Promise<T>;
    const started = load().then((data) => {
      entries.set(key, { data, version, at: now() });
      return data;
    }).finally(() => { loading.delete(flight); });
    loading.set(flight, started);
    return started;
  }

  return { read, clear: () => { entries.clear(); loading.clear(); } };
}
