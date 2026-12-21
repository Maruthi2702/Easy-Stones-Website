import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  NUMBER_PLACEHOLDERS, isLive, needsNumberCheck, numberKey, numberSpaceOf, relatedNumber, resultingNumber, sameNumber,
  searchTokenOf, splitPart, takenMessage, ticketNumberKey, ticketNumberText
} from './deliveryNumber.ts';
import { NUMBER_KEY_SQL } from '../db/schema/operations.ts';

describe('numberKey', () => {
  it('trims, ignores case and collapses inner spacing', () => {
    expect(numberKey('  SO-48213 ')).toBe('so-48213');
    expect(numberKey('so  48213')).toBe('so 48213');
    expect(numberKey('48213\u00a0')).toBe('48213');
    expect(numberKey(48213)).toBe('48213');
  });

  it('reads /N and -N after the number as the same part', () => {
    expect(numberKey('48213/1')).toBe('48213-1');
    expect(numberKey('48213-1')).toBe('48213-1');
    expect(numberKey('48213 / 2')).toBe('48213-2');
    expect(numberKey('48213\u20131')).toBe('48213-1'); // en dash
    expect(numberKey('48213/1')).toBe(numberKey('48213 -1'));
  });

  it('keeps a part and the whole as different numbers, and never strips a prefix', () => {
    expect(numberKey('48213')).not.toBe(numberKey('48213-1'));
    expect(numberKey('48213-1')).not.toBe(numberKey('48213-2'));
    expect(numberKey('SO-48213')).not.toBe(numberKey('48213'));
  });

  it('is empty for nothing or a "none yet" word', () => {
    for (const v of ['', '   ', null, undefined, {}, 'TBD', 'tba', 'N/A', 'n/a', 'NA', 'None', 'unknown', '0', '-', '?']) expect(numberKey(v)).toBe('');
    expect(NUMBER_PLACEHOLDERS.every((p) => numberKey(p) === '')).toBe(true);
    expect(numberKey('10')).toBe('10');
  });
});

describe('which number a ticket is checked by', () => {
  it('is the SO / transfer #, else the invoice number', () => {
    expect(ticketNumberKey({ soNumber: 'A-1', invoiceNumber: 'B-2' })).toBe('a-1');
    expect(ticketNumberKey({ soNumber: '', invoiceNumber: 'B-2' })).toBe('b-2');
    expect(ticketNumberKey({ soNumber: 'TBD', invoiceNumber: 'B-2' })).toBe(''); // a typed SO, even a placeholder, is the number
    expect(ticketNumberKey(null)).toBe('');
    expect(ticketNumberText({ soNumber: ' A-1 ', invoiceNumber: 'B' })).toBe('A-1');
    expect(ticketNumberText({ soNumber: '', invoiceNumber: 'B' })).toBe('B');
    expect(ticketNumberText(undefined)).toBe('');
  });

  it('puts transfers and returns in their own space; jobsite and will call share one', () => {
    expect(numberSpaceOf('transfer')).toBe('transfer');
    expect(numberSpaceOf('return')).toBe('return');
    for (const t of ['jobsite', 'will_call', undefined]) expect(numberSpaceOf(t)).toBe('order');
  });

  it('counts anything not cancelled as live', () => {
    for (const s of ['pending', 'scheduled', 'delayed', 'completed', undefined]) expect(isLive(s)).toBe(true);
    expect(isLive('cancelled')).toBe(false);
  });
});

describe('sameNumber', () => {
  const t = { id: 'a', soNumber: '48213', deliveryType: 'jobsite', status: 'scheduled' };
  it('matches the same live number in the same space', () => {
    expect(sameNumber(t, '48213', 'order')).toBe(true);
    expect(sameNumber({ ...t, status: 'completed' }, '48213', 'order')).toBe(true);
    expect(sameNumber({ ...t, status: 'pending' }, '48213', 'order')).toBe(true);
  });
  it('ignores a cancelled ticket, another space, another number and the ticket being edited', () => {
    expect(sameNumber({ ...t, status: 'cancelled' }, '48213', 'order')).toBe(false);
    expect(sameNumber(t, '48213', 'transfer')).toBe(false);
    expect(sameNumber({ ...t, deliveryType: 'transfer' }, '48213', 'order')).toBe(false);
    expect(sameNumber(t, '48213-1', 'order')).toBe(false);
    expect(sameNumber(t, '48213', 'order', 'a')).toBe(false);
    expect(sameNumber(t, '', 'order')).toBe(false);
  });
  it('a return does not hold its order number, but a second return does', () => {
    expect(sameNumber({ ...t, deliveryType: 'return' }, '48213', numberSpaceOf('jobsite'))).toBe(false);
    expect(sameNumber(t, '48213', numberSpaceOf('return'))).toBe(false);
    expect(sameNumber({ ...t, deliveryType: 'return' }, '48213', numberSpaceOf('return'))).toBe(true);
  });
});

describe('related parts of one order', () => {
  const mk = (soNumber: string, extra = {}) => ({ id: soNumber, soNumber, deliveryType: 'jobsite', status: 'scheduled', ...extra });
  it('the whole and its parts point at each other, but not at unrelated numbers', () => {
    expect(relatedNumber(mk('48213-1'), '48213', 'order')).toBe(true);
    expect(relatedNumber(mk('48213'), '48213-1', 'order')).toBe(true);
    expect(relatedNumber(mk('48213-2'), '48213-1', 'order')).toBe(true);
    expect(relatedNumber(mk('48213'), '48213', 'order')).toBe(false); // the same number is a duplicate, not a relation
    expect(relatedNumber(mk('48214-1'), '48213', 'order')).toBe(false);
    expect(relatedNumber(mk('SO-48213'), 'SO-48999', 'order')).toBe(false); // a shared prefix is not an order
    expect(relatedNumber(mk('TRF-100'), 'TRF-200', 'order')).toBe(false);
  });
  it('skips cancelled tickets, other spaces and the ticket being edited', () => {
    expect(relatedNumber(mk('48213-1', { status: 'cancelled' }), '48213', 'order')).toBe(false);
    expect(relatedNumber(mk('48213-1', { deliveryType: 'transfer' }), '48213', 'order')).toBe(false);
    expect(relatedNumber(mk('48213-1'), '48213', 'order', '48213-1')).toBe(false);
    expect(relatedNumber(mk('48213-1'), '', 'order')).toBe(false);
    expect(relatedNumber(mk('abc-1'), 'abc', 'order')).toBe(false); // no digit: not an order's base
  });
  it('splits a part off a key', () => {
    expect(splitPart('48213-2')).toEqual({ base: '48213', part: '2' });
    expect(splitPart('so-48213-2')).toEqual({ base: 'so-48213', part: '2' });
    expect(splitPart('so-48213')).toEqual({ base: 'so-48213', part: '' });
    expect(splitPart('trf-10482')).toEqual({ base: 'trf-10482', part: '' });
  });
  it('searches by the longest run of letters and digits', () => {
    expect(searchTokenOf('so-48213-1')).toBe('48213');
    expect(searchTokenOf('a-b')).toBe('a');
    expect(searchTokenOf('')).toBe('');
  });
});

describe('does a write need the check?', () => {
  const stored = { soNumber: '48213', deliveryType: 'jobsite', status: 'scheduled' };
  it('a new ticket with a number does; one with none or a placeholder, or a cancelled one, does not', () => {
    expect(needsNumberCheck(null, { soNumber: '48213', deliveryType: 'jobsite' })).toEqual({ space: 'order', key: '48213' });
    expect(needsNumberCheck(null, { soNumber: 'TF-1', deliveryType: 'transfer' })).toEqual({ space: 'transfer', key: 'tf-1' });
    expect(needsNumberCheck(null, { soNumber: '' })).toBeNull();
    expect(needsNumberCheck(null, { soNumber: 'TBD' })).toBeNull();
    expect(needsNumberCheck(null, { soNumber: '48213', status: 'cancelled' })).toBeNull();
  });
  it('an edit that leaves the number alone does not, so an old duplicate can still get its ePOD', () => {
    expect(needsNumberCheck(stored, { soNumber: '48213 ', notes: 'x' } as never)).toBeNull();
    expect(needsNumberCheck(stored, { status: 'completed' })).toBeNull();
    expect(needsNumberCheck(stored, { soNumber: undefined })).toBeNull();
  });
  it('a changed number, a changed space, or a cancelled ticket coming back does', () => {
    expect(needsNumberCheck(stored, { soNumber: '48214' })).toEqual({ space: 'order', key: '48214' });
    expect(needsNumberCheck(stored, { soNumber: '48213/1' })).toEqual({ space: 'order', key: '48213-1' });
    expect(needsNumberCheck(stored, { deliveryType: 'transfer' })).toEqual({ space: 'transfer', key: '48213' });
    expect(needsNumberCheck({ ...stored, status: 'cancelled' }, { status: 'scheduled' })).toEqual({ space: 'order', key: '48213' });
    expect(needsNumberCheck({ ...stored, status: 'cancelled' }, {})).toBeNull(); // still cancelled
  });
  it('reads the ticket as it will stand', () => {
    expect(resultingNumber(stored, { soNumber: 'X-1' })).toEqual({ space: 'order', key: 'x-1', live: true });
    expect(resultingNumber(undefined, {})).toEqual({ space: 'order', key: '', live: true });
  });
});

describe('the words', () => {
  const twin = { location: 'Seattle', date: '2026-12-22', status: 'scheduled', deliveryType: 'jobsite' };
  it('names the branch, day and status, and tells how to deliver the rest', () => {
    const msg = takenMessage(twin, { number: '48213', canSee: true });
    expect(msg).toMatch(/^Already on the schedule: Seattle, Dec 22, scheduled\./);
    expect(msg).toMatch(/Add \/2.*48213\/2/);
    expect(takenMessage(twin, { number: '48213/1', canSee: true })).toMatch(/48213\/2/);
  });
  it('a transfer is by its arrival day and has no "add /2" advice', () => {
    const msg = takenMessage({ location: 'Spokane', date: '2026-12-20', expectedArrivalDate: '2026-12-21', status: 'completed', deliveryType: 'transfer' }, { number: 'TRF-1', canSee: true });
    expect(msg).toBe('Already on the schedule: Spokane, Dec 21, completed.');
  });
  it('another branch’s ticket gives only its branch and status', () => {
    expect(takenMessage(twin, { number: '48213', canSee: false })).toBe('SO / invoice # 48213 is already on the schedule at Seattle (scheduled).');
    expect(takenMessage({ deliveryType: 'transfer' }, { number: 'T', canSee: false })).toBe('Transfer # T is already on the schedule at another branch.');
  });
  it('a pending ticket with no day says so', () => {
    expect(takenMessage({ location: 'Kent', status: 'pending' }, { number: '9', canSee: true })).toMatch(/Kent, no day yet, pending/);
  });
});

describe('the database index agrees with the key (drizzle/0058)', () => {
  const pg = new PGlite();
  afterAll(async () => { await pg.close(); });

  it('the same placeholders are in the migration', () => {
    const sql = readFileSync(new URL('../../drizzle/0058_delivery_live_number.sql', import.meta.url), 'utf8');
    for (const p of NUMBER_PLACEHOLDERS) expect(sql).toContain(`'${p}'`);
    // and no other word is excluded there
    const list = /not in \(([^)]*)\)/.exec(sql)![1].split(',').map((x) => x.trim().replace(/'/g, ''));
    expect(list.sort()).toEqual([...NUMBER_PLACEHOLDERS].sort());
  });

  // What the index calls equal, the key must call equal. Every ASCII sample is run through both.
  const samples = ['48213', ' 48213 ', '48213-1', '48213/1', '48213 / 1', '48213 -1', 'SO-48213', 'so-48213', 'SO  48213', 'TRF-10482',
    'trf/10482', '48213-', '48213/', 'a/b/2', '10', '-1', '/1', '1-1-1', 'x\t1', 'AB 12-3'];
  it('computes the same key for every sample', async () => {
    for (const s of samples) {
      const { rows } = await pg.query<{ k: string }>(`select ${NUMBER_KEY_SQL('so_number')} as k from (select $1::text as so_number) t`, [s]);
      expect(numberKey(s) === '' ? true : rows[0].k === numberKey(s), `sample ${JSON.stringify(s)}: sql ${rows[0].k} vs js ${numberKey(s)}`).toBe(true);
    }
  });
});
