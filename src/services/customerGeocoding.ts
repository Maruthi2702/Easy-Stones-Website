import type { Loose } from '../types/records.ts';
import * as customerData from '../db/customers/index.ts';
import { geocodeAddress, addressKeyOf, hasGeocodingKey } from '../utils/geocode.ts';
import { alertGeocodeBatch } from './geocodeAlert.ts';
import { track } from './pendingWork.ts';
import { startBackground } from './backgroundJob.ts';

/**
 * Map pins for customers that a bulk write created or moved (Excel import, SPS
 * import). A single Add / Edit customer geocodes inline in server.ts; a bulk
 * write can't — 400 rows would sit waiting on 400 Google calls — so it saves
 * them 'pending' and asks for this work once it has finished.
 *
 * **The work list is the database, not a queue in memory.** A customer whose
 * pin is still 'pending' is waiting; `geocodePendingCustomers` walks every such
 * customer (by id, a page at a time) at Google's gentle pace, in a time slice.
 * A slice that runs out of time — 400 lookups take about 50 seconds, more than a
 * request or a Lambda answer may wait — simply stops; whatever is still pending
 * is found by the next one, so nothing freezes half-done. The next slice comes
 * from the scheduled job `customer-geocoding` (src/jobs/registry.ts, every two
 * minutes on Lambda; at start-up and after each bulk write on Render), and the
 * import that created the work starts one at once (`startBackground`: this
 * process on Render, the jobs function on Lambda).
 *
 * Only customers whose address isn't already the one their point came from are
 * asked. One that can't be asked (no address) stays pending and is passed over.
 * What this doesn't cover is scripts/geocode-customers.ts, the manual backfill.
 */
const PAUSE_MS = 120; // same pace as the backfill script: far under Google's limit, slow enough to stop a runaway
const GIVE_UP_AFTER = 10; // lookups in a row that couldn't be asked (key/quota): stop rather than repeat the mistake
const PAGE_SIZE = 100;
/** One run's time: well inside the jobs function's 15 minutes, and a lease the job's keep-alive renews. */
export const SLICE_MS = 4 * 60_000;

const sleepFor = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let afterBatch = () => {};
/** server.ts sets what happens once pins have been written (clear the map's cache, tell open screens). */
export const onCustomersGeocoded = (fn: () => void) => { afterBatch = fn; };

type Candidate = Awaited<ReturnType<typeof customerData.pendingCustomersToGeocode>>[number];
type Failure = { address?: Loose; geocode?: Loose; customerId?: string };

export type GeocodeDeps = {
  list: (afterId: string, limit: number) => Promise<Candidate[]>;
  save: typeof customerData.saveCustomerGeocode;
  geocode: typeof geocodeAddress;
  hasKey: () => boolean;
  alert: (failures: Failure[], looked: number) => unknown;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
};

const realDeps = (): GeocodeDeps => ({
  list: customerData.pendingCustomersToGeocode,
  save: customerData.saveCustomerGeocode,
  geocode: geocodeAddress,
  hasKey: hasGeocodingKey,
  alert: (failures, looked) => alertGeocodeBatch(failures, looked),
  sleep: sleepFor,
  now: Date.now
});

export type GeocodeSlice = {
  /** Customers asked this run. */
  looked: number;
  /** Pins written (found, or a definite "not found"). */
  wrote: number;
  /** True when no pending customer is left to look at; false when the slice stopped for time or for Google. */
  finished: boolean;
  note: string;
};

/**
 * One slice of work: geocodes the pending customers until none is left, the time is up, or Google
 * can't be asked. Safe to run again at any moment — it only ever looks at what is still pending.
 */
export async function geocodePendingCustomers(
  { stopAfterMs = SLICE_MS, pauseMs = PAUSE_MS, pageSize = PAGE_SIZE }: { stopAfterMs?: number; pauseMs?: number; pageSize?: number } = {},
  deps: GeocodeDeps = realDeps()
): Promise<GeocodeSlice> {
  if (!deps.hasKey()) return { looked: 0, wrote: 0, finished: false, note: 'no geocoding key (GOOGLE_GEOCODING_API_KEY)' };
  const deadline = deps.now() + stopAfterMs;
  const failures: Failure[] = [];
  let looked = 0;
  let wrote = 0;
  let unasked = 0;
  let after = '';
  let finished = false;
  let why = '';

  paging: for (;;) {
    const page = await deps.list(after, pageSize);
    if (!page.length) { finished = true; break; }
    after = String(page[page.length - 1]._id);
    for (const customer of page) {
      const key = addressKeyOf(customer.address ?? undefined);
      if (!key || key === (customer.geocode?.addressKey || '')) continue;
      if (deps.now() >= deadline) { why = 'out of time'; break paging; }

      const result = await deps.geocode(customer.address ?? {});
      await deps.save(String(customer._id), result);
      looked++;
      if (result.geocode.status !== 'ok') failures.push({ address: customer.address ?? {}, geocode: result.geocode, customerId: String(customer._id) });
      if (result.geocode.status === 'pending') {
        if (++unasked >= GIVE_UP_AFTER && !wrote) { why = 'Google could not be asked'; break paging; }
      } else {
        unasked = 0;
        wrote++;
      }
      await deps.sleep(pauseMs);
    }
  }

  if (wrote) afterBatch();
  // One email for the whole run (owner's ask, 2026-11-13), never one per row.
  if (failures.length) void deps.alert(failures, looked);
  const pins = `${wrote} pin${wrote === 1 ? '' : 's'} written`;
  const note = finished ? `${pins}, none left waiting` : `${pins}, stopped (${why}) — the next run carries on`;
  return { looked, wrote, finished, note };
}

let queue = Promise.resolve();

/** Runs a slice in this process, one at a time (two bulk writes close together must not ask Google for the same customer twice). */
function enqueueInline() {
  queue = track(queue
    .then(() => geocodePendingCustomers())
    .then((slice) => { if (slice.looked) console.log(`[geocode] ${slice.note}`); })
    .catch((err) => console.error('Background geocoding error:', err)));
  return queue;
}

/**
 * Something bulk-wrote customers: start looking for their pins. Returns at once; errors are logged,
 * never thrown. The ids are only a hint that there is work — every pending customer is looked at, so
 * work an earlier run left behind is finished too. On Lambda the slice runs in the jobs function
 * (BACKGROUND_JOBS_FUNCTION), and the scheduled `customer-geocoding` job is the backstop if that hand-off is lost.
 */
export function geocodeCustomersInBackground(ids: string[] = []) {
  if (!ids.length) return;
  void startBackground('customer-geocoding', {}, () => enqueueInline());
}

/** On server start (Render): carries on with pins an earlier process left pending. */
export function resumePendingGeocoding() {
  void enqueueInline();
}
