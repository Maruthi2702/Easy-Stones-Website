import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { useAppDbForTests } from '../appDb.ts';
import { countRows, deleteOlderThan, listEmails, recordEmails, summaryFor, type NewEmailRow } from './index.ts';

const row = (over: Partial<NewEmailRow> = {}): NewEmailRow => ({ toAddress: 'rep@example.com', role: 'to', subject: 'Hello', kind: 'other', result: 'sent', error: '', runtime: 'render', ...over });

describe('email log data layer', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    await recordEmails([
      row({ toAddress: 'a@example.com', subject: '147 customers to visit this week', kind: 'visit_reminder', sentAt: new Date('2026-12-21T14:42:00Z'), runtime: 'lambda:jobs' }),
      row({ toAddress: 'b@example.com', subject: 'Pending receipts', kind: 'receipt_reminder', result: 'sent_backup', sentAt: new Date('2026-12-21T15:00:00Z') }),
      row({ toAddress: 'c@example.com', role: 'cc', subject: 'Selection Sheet: Ann', kind: 'selection_sheet', result: 'failed', error: 'SES error: x', sentAt: new Date('2026-12-21T16:00:00Z') }),
      row({ toAddress: 'a@example.com', subject: 'Old one', kind: 'daily_report', sentAt: new Date('2025-11-01T10:00:00Z') })
    ], new Date(), db);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('lists newest first with the total', async () => {
    const all = await listEmails({}, db);
    expect(all.total).toBe(4);
    expect(all.rows.map(r => r.toAddress)).toEqual(['c@example.com', 'b@example.com', 'a@example.com', 'a@example.com']);
    expect(all.rows[0]).toMatchObject({ role: 'cc', result: 'failed', error: 'SES error: x', runtime: 'render' });
  });

  it('filters by day (half open), feature and result', async () => {
    const today = { from: new Date('2026-12-21T00:00:00Z'), to: new Date('2026-12-22T00:00:00Z') };
    expect((await listEmails(today, db)).total).toBe(3);
    expect((await listEmails({ ...today, kind: 'visit_reminder' }, db)).rows.map(r => r.toAddress)).toEqual(['a@example.com']);
    expect((await listEmails({ ...today, result: 'failed' }, db)).total).toBe(1);
    expect((await listEmails({ from: new Date('2026-12-21T16:00:00Z'), to: new Date('2026-12-21T16:00:01Z') }, db)).total).toBe(1);
    expect((await listEmails({ to: new Date('2026-12-21T16:00:00Z') }, db)).total).toBe(3); // the end is exclusive
  });

  it('searches the address or the subject, case ignored, and treats % and _ as plain text', async () => {
    expect((await listEmails({ q: 'A@EXAMPLE' }, db)).total).toBe(2);
    expect((await listEmails({ q: 'selection sheet' }, db)).total).toBe(1);
    expect((await listEmails({ q: '%' }, db)).total).toBe(0);
    expect((await listEmails({ q: '_' }, db)).total).toBe(0);
    expect((await listEmails({ q: '   ' }, db)).total).toBe(4);
  });

  it('pages, and caps a page at 100', async () => {
    const p1 = await listEmails({ limit: 2 }, db);
    const p2 = await listEmails({ limit: 2, offset: 2 }, db);
    expect(p1.rows).toHaveLength(2);
    expect(p2.rows).toHaveLength(2);
    expect(p1.total).toBe(4);
    expect(new Set([...p1.rows, ...p2.rows].map(r => r.id)).size).toBe(4);
    expect((await listEmails({ limit: 5000 }, db)).rows).toHaveLength(4);
    expect((await listEmails({ limit: 0 }, db)).rows).toHaveLength(1); // at least one
  });

  it('counts the tiles for the day and search, whatever feature or result is picked', async () => {
    const today = { from: new Date('2026-12-21T00:00:00Z'), to: new Date('2026-12-22T00:00:00Z') };
    expect(await summaryFor(today, db)).toEqual({ total: 3, failed: 1, byKind: { visit_reminder: 1, receipt_reminder: 1, selection_sheet: 1 } });
    expect(await summaryFor({ ...today, kind: 'visit_reminder', result: 'failed' }, db)).toEqual({ total: 3, failed: 1, byKind: { visit_reminder: 1, receipt_reminder: 1, selection_sheet: 1 } });
    expect(await summaryFor({ ...today, q: 'receipts' }, db)).toEqual({ total: 1, failed: 0, byKind: { receipt_reminder: 1 } });
    expect(await summaryFor({ from: new Date('2030-01-01T00:00:00Z') }, db)).toEqual({ total: 0, failed: 0, byKind: {} });
  });

  it('records nothing for no rows, and removes only what is older than the cutoff', async () => {
    expect(await recordEmails([], new Date(), db)).toBe(0);
    expect(await deleteOlderThan(new Date('2025-12-21T00:00:00Z'), db)).toBe(1);
    expect(await countRows(db)).toBe(3);
    expect(await deleteOlderThan(new Date('2025-12-21T00:00:00Z'), db)).toBe(0);
  });

  it('refuses a result or role the table does not know', async () => {
    await expect(recordEmails([row({ result: 'bounced' as never })], new Date(), db)).rejects.toThrow();
    await expect(recordEmails([row({ role: 'bcc' as never })], new Date(), db)).rejects.toThrow();
  });

  it('uses the app\'s own connection when none is handed in', async () => {
    useAppDbForTests(db);
    try {
      const before = await countRows();
      expect(await recordEmails([row({ subject: 'Default connection' })], new Date('2026-12-22T01:00:00Z'))).toBe(1);
      expect((await listEmails({ q: 'Default connection' })).total).toBe(1);
      expect((await summaryFor({ q: 'Default connection' })).total).toBe(1);
      expect(await deleteOlderThan(new Date('2020-01-01T00:00:00Z'))).toBe(0);
      expect(await countRows()).toBe(before + 1);
    } finally { useAppDbForTests(null); }
  });
});
