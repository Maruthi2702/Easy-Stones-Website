import { describe, it, expect, vi } from 'vitest';
import { applyCleanup, daysToCheck, findDuplicateGroups, findSplitOrders, isProtected, reportDaysOf } from './deliveryDuplicates.ts';

const mk = (id: string, over: Record<string, unknown> = {}) => ({
  id, soNumber: '48213', deliveryType: 'jobsite', status: 'scheduled', customerName: 'Acme Stone', address: '1 Main St', date: '2026-12-22',
  numberOfSlabs: 4, truckId: '', location: 'Seattle', createdAt: '2026-12-01T10:00:00Z', ...over
});

describe('finding duplicates', () => {
  it('ignores single numbers, cancelled tickets, tickets with no number and the parts of one order', () => {
    const groups = findDuplicateGroups([
      mk('a'), mk('b', { soNumber: '48213-1' }), mk('c', { soNumber: '48213/2' }),   // three different numbers
      mk('d', { soNumber: '99', status: 'cancelled' }), mk('e', { soNumber: '99' }),  // one live
      mk('f', { soNumber: '' }), mk('g', { soNumber: 'TBD' }), mk('h', { soNumber: 'tbd' })
    ]);
    expect(groups).toEqual([]);
  });

  it('twins: keeps the one with a driver and a day, proposes the rest', () => {
    const [g] = findDuplicateGroups([mk('a'), mk('b', { truckId: 'drv_angel' }), mk('c', { soNumber: ' 48213 ' })]);
    expect(g.kind).toBe('twins');
    expect(g.keep?.id).toBe('b');
    expect(g.cancel.map(t => t.id).sort()).toEqual(['a', 'c']);
    expect(g.review).toEqual([]);
  });

  it('with nothing to tell them apart keeps the oldest', () => {
    const [g] = findDuplicateGroups([mk('b', { createdAt: '2026-12-03T00:00:00Z' }), mk('a', { createdAt: '2026-12-01T00:00:00Z' })]);
    expect(g.keep?.id).toBe('a');
    expect(g.cancel.map(t => t.id)).toEqual(['b']);
  });

  it('keeps a completed or signed ticket and never cancels one', () => {
    const signed = mk('s', { status: 'completed', pod: { verified: true } });
    const [g] = findDuplicateGroups([mk('a', { truckId: 'drv_x' }), signed]);
    expect(g.keep?.id).toBe('s');
    expect(g.cancel.map(t => t.id)).toEqual(['a']);
    expect(isProtected(signed)).toBe(true);
    expect(isProtected(mk('r', { receivedAt: '2026-12-02' }))).toBe(true);
    expect(isProtected(mk('p'))).toBe(false);
  });

  it('two completed ones are left for a person', () => {
    const [g] = findDuplicateGroups([mk('a', { status: 'completed' }), mk('b', { status: 'completed' })]);
    expect(g.keep).toBeNull();
    expect(g.cancel).toEqual([]);
    expect(g.review[0]).toMatch(/completed, signed for or received/);
  });

  it('a protected extra beside the keeper is listed, not cancelled', () => {
    const [g] = findDuplicateGroups([mk('a', { status: 'completed', pod: { verified: true } }), mk('b', { receivedAt: '2026-12-02' })]);
    expect(g.keep).toBeNull(); // two protected
    const [h] = findDuplicateGroups([mk('a', { status: 'completed', truckId: 'x' }), mk('b', { receivedAt: '2026-12-02', status: 'scheduled' }), mk('c')]);
    expect(h.cancel.map(t => t.id)).toEqual([]);
  });

  it('the same number on different jobs is never proposed', () => {
    const [g] = findDuplicateGroups([mk('a'), mk('b', { customerName: 'Other Co' })]);
    expect(g.kind).toBe('differs');
    expect(g.keep).toBeNull();
    expect(g.cancel).toEqual([]);
    expect(g.review[0]).toMatch(/different jobs/);
    for (const diff of [{ address: '2 Elm' }, { date: '2026-12-23' }, { numberOfSlabs: 5 }]) {
      expect(findDuplicateGroups([mk('a'), mk('b', diff)])[0].kind).toBe('differs');
    }
  });

  it('a transfer is the same job by its From and To, and a transfer is not an order', () => {
    const tr = (id: string, over = {}) => mk(id, { deliveryType: 'transfer', soNumber: 'TRF-1', location: 'Spokane', transferDestination: 'Seattle', date: '2026-12-20', expectedArrivalDate: '2026-12-21', ...over });
    const [g] = findDuplicateGroups([tr('a', { truckId: 'x' }), tr('b', { date: '2026-12-21', numberOfSlabs: 9 })]);
    expect(g.kind).toBe('twins');
    expect(g.space).toBe('transfer');
    expect(g.cancel.map(t => t.id)).toEqual(['b']);
    expect(findDuplicateGroups([tr('a'), tr('b', { transferDestination: 'Kent' })])[0].kind).toBe('differs');
    // an order and a transfer with one number are two numbers
    expect(findDuplicateGroups([mk('o', { soNumber: 'TRF-1' }), tr('t')])).toEqual([]);
  });

  it('a ticket on a submitted Daily Report day is listed and left alone', () => {
    const [g] = findDuplicateGroups([mk('a', { truckId: 'x' }), mk('b')], [{ location: 'Seattle', date: '2026-12-22' }]);
    expect(g.keep?.id).toBe('a');
    expect(g.cancel).toEqual([]);
    expect(g.review[0]).toMatch(/submitted Daily Report \(Seattle 2026-12-22\)/);
  });

  it('a transfer’s arrival day at the destination counts too', () => {
    const t = mk('a', { deliveryType: 'transfer', location: 'Spokane', transferDestination: 'Seattle', date: '2026-12-20', expectedArrivalDate: '2026-12-21' });
    expect(reportDaysOf(t)).toEqual([{ location: 'Spokane', date: '2026-12-20' }, { location: 'Seattle', date: '2026-12-21' }]);
    expect(reportDaysOf(mk('b', { date: '' }))).toEqual([]);
    expect(daysToCheck([t, t, mk('c')])).toHaveLength(3);
  });

  it('lists groups by number', () => {
    const groups = findDuplicateGroups([mk('a', { soNumber: '2' }), mk('b', { soNumber: '2' }), mk('c', { soNumber: '1' }), mk('d', { soNumber: '1' })]);
    expect(groups.map(g => g.number)).toEqual(['1', '2']);
  });
});

describe('orders delivered in parts', () => {
  it('lists the numbers that share an order, and not prefixes or single numbers', () => {
    const splits = findSplitOrders([
      mk('a', { soNumber: '48213' }), mk('b', { soNumber: '48213-1' }), mk('c', { soNumber: '48213/2' }),
      mk('d', { soNumber: 'SO-1' }), mk('e', { soNumber: 'SO-2' }), mk('f', { soNumber: '7' }),
      mk('g', { soNumber: '48213-3', status: 'cancelled' }), mk('h', { soNumber: '' }),
      mk('t', { soNumber: '5', deliveryType: 'transfer' }), mk('u', { soNumber: '5-1', deliveryType: 'transfer' })
    ]);
    expect(splits).toEqual([{ base: '48213', numbers: ['48213', '48213-1', '48213/2'] }]);
  });
});

describe('the clean-up', () => {
  const groups = () => findDuplicateGroups([mk('a', { truckId: 'x' }), mk('b'), mk('c'), mk('z', { soNumber: '5', customerName: 'N1' }), mk('y', { soNumber: '5', customerName: 'N2' })]);

  it('a dry run changes nothing and says what it would cancel', async () => {
    const cancel = vi.fn();
    const out = await applyCleanup(groups(), { apply: false, cancel });
    expect(cancel).not.toHaveBeenCalled();
    expect(out.wouldCancel.sort()).toEqual(['b', 'c']);
    expect(out.cancelled).toEqual([]);
  });

  it('--apply cancels the proposed tickets, naming the one it kept, and nothing else', async () => {
    const cancel = vi.fn(async () => {});
    const out = await applyCleanup(groups(), { apply: true, cancel });
    expect(out.cancelled.sort()).toEqual(['b', 'c']);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cancel.mock.calls.every(([, keeper]: unknown[]) => (keeper as { id: string }).id === 'a')).toBe(true);
  });

  it('stops at the first failure instead of carrying on', async () => {
    const cancel = vi.fn(async () => { throw new Error('db down'); });
    await expect(applyCleanup(groups(), { apply: true, cancel })).rejects.toThrow('db down');
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
