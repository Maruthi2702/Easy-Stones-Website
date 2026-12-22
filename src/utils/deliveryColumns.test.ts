import type { Loose } from '../types/records.ts';
import { describe, it, expect } from 'vitest';
import {
  defaultColumnOrder,
  orderBoardColumns,
  orderBranchFor,
  isDefaultOrder,
  cleanColumnOrder,
  moveItem,
  MAX_SAVED_COLUMNS,
  visitingColumns,
  isLockedColumn
} from './deliveryColumns.ts';
import { WILL_CALL_COLUMN_ID } from './deliveryTypes.ts';

const col = (username: unknown, name = username): Loose => ({ id: `drv_${username}`, name, driver: name, username });
const thirdParty = col('3rd party - contract', '3rd Party - Contract');
const angel = col('angel', 'Angel');
const brock = col('brock', 'Brock');
const willCall = { id: WILL_CALL_COLUMN_ID, name: 'Will Call', driver: 'Will Call', isWillCall: true };
const ids = (cols: Loose[]) => cols.map((c: Loose) => c.id);

describe('defaultColumnOrder', () => {
  it('puts our drivers A–Z first, then contract trucks, then Will Call', () => {
    // The order the logins were created in — what the board used to show.
    expect(ids(defaultColumnOrder([thirdParty, willCall, brock, angel]))).toEqual([
      angel.id, brock.id, thirdParty.id, WILL_CALL_COLUMN_ID
    ]);
  });

  it('sorts names without caring about case', () => {
    const zed = col('zed', 'zed');
    const amy = col('amy', 'Amy');
    expect(ids(defaultColumnOrder([zed, amy]))).toEqual([amy.id, zed.id]);
  });

  it('does not change the list it was given', () => {
    const list = [brock, angel];
    defaultColumnOrder(list);
    expect(list).toEqual([brock, angel]);
  });
});

describe('orderBoardColumns', () => {
  const all = [thirdParty, angel, brock, willCall];

  it('uses the default order when the branch has none saved', () => {
    expect(ids(orderBoardColumns(all, null))).toEqual([angel.id, brock.id, thirdParty.id, WILL_CALL_COLUMN_ID]);
    expect(ids(orderBoardColumns(all, []))).toEqual([angel.id, brock.id, thirdParty.id, WILL_CALL_COLUMN_ID]);
  });

  it('follows the saved order, Will Call included', () => {
    const saved = [WILL_CALL_COLUMN_ID, brock.id, thirdParty.id, angel.id];
    expect(ids(orderBoardColumns(all, saved))).toEqual(saved);
  });

  it('skips saved ids that are no longer columns', () => {
    const saved = ['drv_gone', brock.id, angel.id, thirdParty.id, WILL_CALL_COLUMN_ID];
    expect(ids(orderBoardColumns(all, saved))).toEqual([brock.id, angel.id, thirdParty.id, WILL_CALL_COLUMN_ID]);
  });

  it('puts a new driver before the contract trucks and Will Call', () => {
    const cara = col('cara', 'Cara');
    const saved = [brock.id, angel.id, thirdParty.id, WILL_CALL_COLUMN_ID];
    expect(ids(orderBoardColumns([...all, cara], saved))).toEqual([
      brock.id, angel.id, cara.id, thirdParty.id, WILL_CALL_COLUMN_ID
    ]);
  });

  it('keeps several new drivers A–Z among themselves', () => {
    const cara = col('cara', 'Cara');
    const dan = col('dan', 'Dan');
    const saved = [brock.id, thirdParty.id];
    expect(ids(orderBoardColumns([dan, brock, cara, thirdParty], saved))).toEqual([
      brock.id, cara.id, dan.id, thirdParty.id
    ]);
  });

  it('puts a new contract truck before Will Call', () => {
    const freight = col('third party freight', 'Third Party Freight');
    const saved = [brock.id, angel.id, WILL_CALL_COLUMN_ID];
    expect(ids(orderBoardColumns([angel, brock, freight, willCall], saved))).toEqual([
      brock.id, angel.id, freight.id, WILL_CALL_COLUMN_ID
    ]);
  });

  it('adds a new column at the end when nothing later in the default is saved', () => {
    const saved = [brock.id, angel.id];
    expect(ids(orderBoardColumns(all, saved))).toEqual([brock.id, angel.id, thirdParty.id, WILL_CALL_COLUMN_ID]);
  });
});

describe('orderBranchFor', () => {
  it('follows the branch picked in Location', () => {
    expect(orderBranchFor('Salt Lake City', ['Salt Lake City', 'Seattle'])).toBe('Salt Lake City');
  });
  it('gives a one-branch login its own branch although its filter is All Locations', () => {
    expect(orderBranchFor('', ['Salt Lake City'])).toBe('Salt Lake City');
  });
  it('leaves All Locations on the default for someone with several branches', () => {
    expect(orderBranchFor('', ['Salt Lake City', 'Seattle'])).toBe('');
    expect(orderBranchFor('', [])).toBe('');
  });
});

describe('isDefaultOrder', () => {
  it('is true only for exactly the default order', () => {
    const all = [thirdParty, angel, brock, willCall];
    expect(isDefaultOrder(all, [angel.id, brock.id, thirdParty.id, WILL_CALL_COLUMN_ID])).toBe(true);
    expect(isDefaultOrder(all, [brock.id, angel.id, thirdParty.id, WILL_CALL_COLUMN_ID])).toBe(false);
    expect(isDefaultOrder(all, [angel.id, brock.id])).toBe(false);
  });
});

describe('cleanColumnOrder', () => {
  it('keeps a valid list, trimmed', () => {
    expect(cleanColumnOrder([' drv_angel ', WILL_CALL_COLUMN_ID])).toEqual(['drv_angel', WILL_CALL_COLUMN_ID]);
  });

  it('accepts an empty list (back to default)', () => {
    expect(cleanColumnOrder([])).toEqual([]);
  });

  it('refuses anything that is not a list of unique, non-empty strings', () => {
    expect(cleanColumnOrder('drv_angel')).toBeNull();
    expect(cleanColumnOrder(null)).toBeNull();
    expect(cleanColumnOrder(['drv_angel', 3])).toBeNull();
    expect(cleanColumnOrder(['drv_angel', ' '])).toBeNull();
    expect(cleanColumnOrder(['drv_angel', 'drv_angel'])).toBeNull();
    expect(cleanColumnOrder(['x'.repeat(201)])).toBeNull();
  });

  it('refuses a list longer than the cap', () => {
    const many = Array.from({ length: MAX_SAVED_COLUMNS + 1 }, (_, i) => `drv_${i}`);
    expect(cleanColumnOrder(many)).toBeNull();
  });
});

describe('moveItem', () => {
  it('moves one item and leaves the original alone', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(list, 2, 0)).toEqual(['c', 'a', 'b']);
    expect(list).toEqual(['a', 'b', 'c']);
  });

  it('ignores moves off either end', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 1, 2)).toBe(list);
  });
});

describe('visitingColumns (issue 4: another branch\'s driver on an incoming transfer)', () => {
  const transfer = (truckId: string, driver = 'Sergio', extra: Loose = {}): Loose => ({ id: `t-${truckId}-${extra.date || 'd'}`, deliveryType: 'transfer', truckId, driver, location: 'Seattle', ...extra });

  it('makes one read-only column for a transfer whose driver has no column here', () => {
    const cols = visitingColumns([angel, brock], [transfer('drv_sergio')]);
    expect(cols).toHaveLength(1);
    expect(cols[0]).toMatchObject({ id: 'drv_sergio', name: 'Sergio', driver: 'Sergio', visiting: true, location: 'Seattle' });
  });

  it('makes one column however many transfers (or days) the driver has', () => {
    const cols = visitingColumns([angel], [transfer('drv_sergio', 'Sergio', { date: '2026-12-22' }), transfer('drv_sergio', 'Sergio', { date: '2026-12-23' })]);
    expect(cols).toHaveLength(1);
  });

  it('makes nothing when the board already has the driver\'s column', () => {
    expect(visitingColumns([angel, col('sergio', 'Sergio')], [transfer('drv_sergio')])).toEqual([]);
  });

  it('only looks at transfers: another kind of ticket never adds a column', () => {
    const jobsite = { id: 'j1', deliveryType: 'jobsite', truckId: 'drv_ghost', driver: 'Ghost' };
    expect(visitingColumns([angel], [jobsite as Loose])).toEqual([]);
  });

  it('ignores a transfer with no driver, a will call column and a cancelled transfer', () => {
    expect(visitingColumns([angel], [
      transfer(''),
      { id: 'c1', deliveryType: 'transfer', truckId: 'drv_sergio', status: 'cancelled' } as Loose
    ])).toEqual([]);
  });

  it('falls back to the username when the ticket has no driver name', () => {
    const cols = visitingColumns([], [transfer('drv_sergio', '')]);
    expect(cols[0]!.driver).toBe('sergio');
  });

  it('takes the name from a later ticket if the first had none', () => {
    const cols = visitingColumns([], [transfer('drv_sergio', ''), transfer('drv_sergio', 'Sergio R.')]);
    expect(cols[0]!.driver).toBe('Sergio R.');
  });

  it('is tolerant of empty input', () => {
    expect(visitingColumns()).toEqual([]);
  });
});

describe('isLockedColumn', () => {
  it('locks a former driver and a visiting driver, not an ordinary one', () => {
    expect(isLockedColumn({ inactive: true })).toBe(true);
    expect(isLockedColumn({ visiting: true })).toBe(true);
    expect(isLockedColumn(angel)).toBe(false);
    expect(isLockedColumn(null)).toBe(false);
  });
});
