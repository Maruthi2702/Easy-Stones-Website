/** Filling statement months for lines uploaded before them (scripts/card-statement-months.ts), on an in-memory Postgres. */
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { fillStatementMonths } from './statementMonths.ts';

let client: PGlite, db: Db;
const line = (reference: string, day: string, cents: number, lastImportId: string, o: Record<string, unknown> = {}) =>
  ({ reference, issuer: 'amex', day, description: 'SHOP', digits: '92069', cents, kind: cents > 0 ? 'charge' : 'credit', firstImportId: lastImportId, lastImportId, ...o });

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(imports).values([
    { id: 'week', issuer: 'amex', periodFrom: '2026-10-20', periodTo: '2026-10-29', lines: 1, added: 1 },
    { id: 'nov', issuer: 'amex', periodFrom: '2026-10-30', periodTo: '2026-11-27', lines: 3, added: 2 },
    { id: 'enc', issuer: 'encore', periodFrom: '2026-10-14', periodTo: '2026-11-14', lines: 1, added: 1 },
    { id: 'done', issuer: 'amex', periodFrom: '2026-11-28', periodTo: '2026-12-27', lines: 1, added: 1, statementMonth: '2026-12' }
  ]);
  await db.insert(lines).values([
    // On the October week's upload first, then on the November statement: November's.
    line('oct28', '2026-10-28', 1000, 'nov'),
    line('nov05', '2026-11-05', 2000, 'nov'),
    line('pay', '2026-11-20', -5000, 'nov', { description: 'ONLINE PAYMENT - THANK YOU' }),
    line('enc1', '2026-10-20', 700, 'enc', { issuer: 'encore', digits: '3992' }),
    line('gone', '2026-09-10', 300, 'nope'),
    line('set', '2026-12-02', 400, 'done', { statementMonth: '2026-12' })
  ]);
}, 60_000);
afterAll(async () => { await client?.close(); });

describe('filling statement months', () => {
  it('a dry run says what each month would hold and changes nothing', async () => {
    const r = await fillStatementMonths(db);
    expect(r).toMatchObject({ uploads: 3, lines: 5, noUpload: 1 });
    expect(r.plan).toEqual([
      { issuer: 'amex', month: '2026-09', lines: 1, earliest: '2026-09-10', latest: '2026-09-10', pnlCents: 300, totalCents: 300 },
      { issuer: 'amex', month: '2026-11', lines: 3, earliest: '2026-10-28', latest: '2026-11-20', pnlCents: 3000, totalCents: -2000 },
      { issuer: 'encore', month: '2026-11', lines: 1, earliest: '2026-10-20', latest: '2026-10-20', pnlCents: 700, totalCents: 700 }
    ]);
    expect((await db.select().from(lines)).filter((l) => l.statementMonth).map((l) => l.reference)).toEqual(['set']);
  });

  it('--apply fills lines by their last upload and uploads by their last day, and a second run finds nothing', async () => {
    await fillStatementMonths(db, { apply: true });
    const months = Object.fromEntries((await db.select().from(lines)).map((l) => [l.reference, l.statementMonth]));
    expect(months).toEqual({ oct28: '2026-11', nov05: '2026-11', pay: '2026-11', enc1: '2026-11', gone: '2026-09', set: '2026-12' });
    const ups = Object.fromEntries((await db.select().from(imports)).map((u) => [u.id, u.statementMonth]));
    expect(ups).toEqual({ week: '2026-10', nov: '2026-11', enc: '2026-11', done: '2026-12' });
    expect(await fillStatementMonths(db, { apply: true })).toMatchObject({ uploads: 0, lines: 0, plan: [] });
  });
});
