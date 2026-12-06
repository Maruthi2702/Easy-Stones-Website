import { describe, expect, it, vi } from 'vitest';
import { geocodePendingCustomers, type GeocodeDeps } from './customerGeocoding.ts';

type Row = { _id: string; address: Record<string, string>; geocode: { addressKey: string } };

/** A fake database of customers and a fake Google: `status` per id says what Google answers; a saved answer takes the customer off the list. */
function world(count: number, { noAddress = [] as number[], answer = (_i: number): string => 'ok' } = {}) {
  const id = (i: number) => `c${String(i).padStart(4, '0')}`;
  const rows = new Map<string, { row: Row; status: string }>();
  for (let i = 0; i < count; i++) {
    rows.set(id(i), { row: { _id: id(i), address: noAddress.includes(i) ? {} : { street: `${i} Pine St`, city: 'Seattle', state: 'WA', zipCode: '98101' }, geocode: { addressKey: '' } }, status: 'pending' });
  }
  const asked: string[] = [];
  let clock = 0;
  const deps: GeocodeDeps = {
    list: async (after, limit) => [...rows.values()].filter((r) => r.status === 'pending' && r.row._id > after).sort((a, b) => a.row._id.localeCompare(b.row._id)).slice(0, limit).map((r) => r.row),
    save: async (customerId, result) => { rows.get(String(customerId))!.status = result.geocode.status; },
    geocode: async (address) => {
      const i = Number(String(address.street).split(' ')[0]);
      asked.push(id(i));
      const status = answer(i);
      return { coordinates: { lat: 1, lng: 2 }, geocode: { status, precision: '', formattedAddress: '', addressKey: status === 'pending' ? '' : 'k', updatedAt: new Date(), error: '' } } as never;
    },
    hasKey: () => true,
    alert: vi.fn(),
    sleep: async (ms) => { clock += ms; },
    now: () => clock
  };
  return { deps, rows, asked, pendingLeft: () => [...rows.values()].filter((r) => r.status === 'pending').length };
}

describe('the geocoding slice', () => {
  it('400 customers take longer than one run may: the first stops, the next finishes, none is left frozen', async () => {
    const w = world(400);
    // 120 ms between lookups = 48 s for 400; a run allowed 20 s gets through about 167.
    const first = await geocodePendingCustomers({ stopAfterMs: 20_000, pauseMs: 120, pageSize: 50 }, w.deps);
    expect(first.finished).toBe(false);
    expect(first.wrote).toBeGreaterThan(100);
    expect(first.wrote).toBeLessThan(400);
    expect(first.note).toMatch(/next run carries on/);
    expect(w.pendingLeft()).toBe(400 - first.wrote);

    const second = await geocodePendingCustomers({ stopAfterMs: 120_000, pauseMs: 120, pageSize: 50 }, w.deps);
    expect(second.finished).toBe(true);
    expect(w.pendingLeft()).toBe(0);
    expect(first.wrote + second.wrote).toBe(400);
    expect(new Set(w.asked).size).toBe(400);   // nobody was asked twice
    expect(w.asked).toHaveLength(400);
  });

  it('a customer that cannot be asked (no address) is passed over, not read forever, and the rest are done', async () => {
    const w = world(30, { noAddress: [0, 1, 2] });
    const r = await geocodePendingCustomers({ stopAfterMs: 60_000, pageSize: 5 }, w.deps);
    expect(r.finished).toBe(true);
    expect(r.wrote).toBe(27);
    expect(w.pendingLeft()).toBe(3);
  });

  it('stops when Google cannot be asked (quota / key) instead of repeating the mistake, leaving them pending for later', async () => {
    const w = world(40, { answer: () => 'pending' });
    const r = await geocodePendingCustomers({ stopAfterMs: 60_000, pageSize: 100 }, w.deps);
    expect(r.finished).toBe(false);
    expect(r.wrote).toBe(0);
    expect(w.asked).toHaveLength(10);
    expect(r.note).toMatch(/could not be asked/);
  });

  it('sends one alert for the whole run, for the ones that did not get a pin', async () => {
    const w = world(20, { answer: (i) => (i % 5 === 0 ? 'failed' : 'ok') });
    await geocodePendingCustomers({ stopAfterMs: 60_000, pageSize: 7 }, w.deps);
    expect(w.deps.alert).toHaveBeenCalledTimes(1);
    expect((w.deps.alert as ReturnType<typeof vi.fn>).mock.calls[0][0]).toHaveLength(4);
  });

  it('does nothing without a geocoding key', async () => {
    const w = world(5);
    const r = await geocodePendingCustomers({}, { ...w.deps, hasKey: () => false });
    expect(r).toMatchObject({ looked: 0, finished: false });
    expect(w.asked).toEqual([]);
  });
});
