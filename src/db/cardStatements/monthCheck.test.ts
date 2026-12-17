/** Which stored statement months sit where the owner's convention puts them, on an in-memory Postgres. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { monthCheck, monthOfClosing } from './monthCheck.ts';

let client: PGlite, db: Db;
const line = (reference: string, issuer: string, day: string, month: string | null) =>
  ({ reference, issuer, day, digits: '3992', cents: 100, kind: 'charge', firstImportId: 'i', lastImportId: 'i', statementMonth: month });
const upload = (id: string, issuer: string, statementMonth: string, fileName: string, cycles: { day: string; month: string; count: number }[]) =>
  ({ id, issuer, fileName, statementMonth, lines: 1, added: 1, summary: cycles.length ? { cycles } : {}, at: new Date('2026-12-10T10:00:00Z') });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
});
afterEach(async () => { await client.close(); });

describe('monthOfClosing', () => {
  it('Encore is named for the month it starts in, Amex for the month it closes in', () => {
    expect(monthOfClosing('encore', '2026-12-14')).toBe('2026-11');
    expect(monthOfClosing('encore', '2026-11-16')).toBe('2026-10');
    expect(monthOfClosing('encore', '2027-01-14')).toBe('2026-12');
    expect(monthOfClosing('amex', '2026-11-27')).toBe('2026-11');
  });
});

describe('monthCheck', () => {
  it('finds an Encore month stored by the old closing-month rule one month late, and leaves a month that fits alone', async () => {
    await db.insert(lines).values([
      // Encore Oct 13 – Nov 16 (closing Nov 16) filed under November by the old default: a month late.
      line('e1', 'encore', '2026-10-14', '2026-11'), line('e2', 'encore', '2026-10-30', '2026-11'), line('e3', 'encore', '2026-11-15', '2026-11'),
      // Encore Nov 15 – Dec 13 (closing Dec 14) filed under November: where the owner puts it.
      line('e4', 'encore', '2026-11-20', '2026-11'),
      // Amex Oct 26 – Nov 27 under November: fits.
      line('a1', 'amex', '2026-10-26', '2026-11'), line('a2', 'amex', '2026-11-10', '2026-11'), line('a3', 'amex', '2026-11-27', '2026-11')
    ]);
    await db.insert(imports).values([
      upload('u1', 'encore', '2026-11', 'Transactions-11_16_2026 - Encore.xlsx', [{ day: '2026-11-16', month: '2026-11', count: 3 }]),
      upload('u2', 'amex', '2026-11', "activity Nov'26.xlsx", [])
    ]);
    const rows = await monthCheck(db);
    const encore = rows.find((r) => r.issuer === 'encore')!;
    expect(encore).toMatchObject({ month: '2026-11', lines: 4, first: '2026-10-14', last: '2026-11-20', closingSays: ['2026-10'], off: true });
    expect(encore.uploads).toEqual([{ file: 'Transactions-11_16_2026 - Encore.xlsx', at: '2026-12-10', closing: ['2026-11-16'] }]);
    expect(rows.find((r) => r.issuer === 'amex')).toMatchObject({ month: '2026-11', lines: 3, hint: null, closingSays: [], off: false });
  });

  it('an upload whose closing day puts it on the month it is filed under is fine, and the lines’ middle day ignores a few stragglers', async () => {
    await db.insert(lines).values([
      line('s1', 'amex', '2026-08-26', '2026-10'), line('s2', 'amex', '2026-10-05', '2026-10'), line('s3', 'amex', '2026-10-10', '2026-10'), line('s4', 'amex', '2026-10-20', '2026-10'),
      line('n1', 'encore', '2026-11-16', '2026-11'), line('n2', 'encore', '2026-12-01', '2026-11'), line('n3', 'encore', '2026-12-13', '2026-11')
    ]);
    await db.insert(imports).values([upload('u3', 'encore', '2026-11', "Encore Transactions Final Nov'26.xlsx", [{ day: '2026-12-14', month: '2026-12', count: 3 }])]);
    const rows = await monthCheck(db);
    expect(rows.find((r) => r.issuer === 'amex')).toMatchObject({ first: '2026-08-26', median: '2026-10-05', hint: null, off: false });
    expect(rows.find((r) => r.issuer === 'encore')).toMatchObject({ closingSays: ['2026-11'], hint: null, off: false });
  });

  it('lines with no statement month yet are listed apart, and a month with no lines is not made up', async () => {
    await db.insert(lines).values([line('x1', 'amex', '2026-09-15', null)]);
    expect(await monthCheck(db)).toMatchObject([{ issuer: 'amex', month: '', lines: 1, hint: null, off: false }]);
  });
});
