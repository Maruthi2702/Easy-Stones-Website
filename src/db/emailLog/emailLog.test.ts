import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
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
    // One call is one email.
    await recordEmails([row({ toAddress: 'a@example.com', subject: '147 customers to visit this week', kind: 'visit_reminder', sentAt: new Date('2026-12-21T14:42:00Z'), runtime: 'lambda:jobs' })], new Date(), db);
    await recordEmails([row({ toAddress: 'b@example.com', subject: 'Pending receipts', kind: 'receipt_reminder', result: 'sent_backup', sentAt: new Date('2026-12-21T15:00:00Z') })], new Date(), db);
    await recordEmails([row({ toAddress: 'c@example.com', role: 'cc', subject: 'Selection Sheet: Ann', kind: 'selection_sheet', result: 'failed', error: 'SES error: x', sentAt: new Date('2026-12-21T16:00:00Z') })], new Date(), db);
    await recordEmails([row({ toAddress: 'a@example.com', subject: 'Old one', kind: 'daily_report', sentAt: new Date('2025-11-01T10:00:00Z') })], new Date(), db);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('lists newest first with the total', async () => {
    const all = await listEmails({}, db);
    expect(all.total).toBe(4);
    expect(all.rows.map(r => r.recipients[0]!.address)).toEqual(['c@example.com', 'b@example.com', 'a@example.com', 'a@example.com']);
    expect(all.rows[0]).toMatchObject({ recipients: [{ address: 'c@example.com', role: 'cc' }], result: 'failed', error: 'SES error: x', runtime: 'render' });
  });

  it('filters by day (half open), feature and result', async () => {
    const today = { from: new Date('2026-12-21T00:00:00Z'), to: new Date('2026-12-22T00:00:00Z') };
    expect((await listEmails(today, db)).total).toBe(3);
    expect((await listEmails({ ...today, kind: 'visit_reminder' }, db)).rows.map(r => r.recipients[0]!.address)).toEqual(['a@example.com']);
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

  it('is one email however many people it went to', async () => {
    const at = new Date('2026-12-23T08:00:00Z');
    const day = { from: new Date('2026-12-23T00:00:00Z'), to: new Date('2026-12-24T00:00:00Z') };
    await recordEmails([row({ toAddress: 'sree@example.com', subject: 'Daily Work Report', kind: 'daily_report', sentAt: at }), row({ toAddress: 'krish@example.com', subject: 'Daily Work Report', kind: 'daily_report', sentAt: at }),
      row({ toAddress: 'boss@example.com', role: 'cc', subject: 'Daily Work Report', kind: 'daily_report', sentAt: at })], at, db);
    await recordEmails([row({ toAddress: 'sree@example.com', subject: 'Daily Work Report', kind: 'daily_report', sentAt: at })], at, db); // another, same second and subject
    const list = await listEmails(day, db);
    expect(list.total).toBe(2);
    expect(list.rows).toHaveLength(2);
    const three = list.rows.find(r => r.recipients.length === 3)!;
    expect(three.recipients).toEqual([{ address: 'krish@example.com', role: 'to' }, { address: 'sree@example.com', role: 'to' }, { address: 'boss@example.com', role: 'cc' }]);
    expect(list.rows.find(r => r.recipients.length === 1)!.recipients).toEqual([{ address: 'sree@example.com', role: 'to' }]);
    expect(await summaryFor(day, db)).toEqual({ total: 2, failed: 0, byKind: { daily_report: 2 } });
    // A search that matches one recipient still shows the whole email, once.
    const found = await listEmails({ ...day, q: 'boss@' }, db);
    expect(found.total).toBe(1);
    expect(found.rows[0]!.recipients).toHaveLength(3);
    // A page is a page of emails, not of recipients.
    expect((await listEmails({ ...day, limit: 1 }, db)).rows).toHaveLength(1);
    expect((await listEmails({ ...day, limit: 1, offset: 1 }, db)).rows).toHaveLength(1);
    expect((await listEmails({ ...day, limit: 1, offset: 2 }, db)).rows).toHaveLength(0);
    await db.execute(sql`delete from email_log where sent_at >= ${at}`);
  });

  it('counts a failed email once, and an older row with no message id as an email of its own', async () => {
    const at = new Date('2026-12-24T08:00:00Z');
    const day = { from: new Date('2026-12-24T00:00:00Z'), to: new Date('2026-12-25T00:00:00Z') };
    await recordEmails([row({ toAddress: 'x@example.com', result: 'failed', error: 'no', sentAt: at }), row({ toAddress: 'y@example.com', result: 'failed', error: 'no', sentAt: at })], at, db);
    await db.execute(sql`insert into email_log (id, sent_at, to_address, role, subject, kind, result, error, runtime) values ('aaaaaaaaaaaaaaaaaaaaaaa1', ${at}, 'old1@example.com', 'to', 'Before', 'other', 'sent', '', 'render'), ('aaaaaaaaaaaaaaaaaaaaaaa2', ${at}, 'old2@example.com', 'to', 'Before', 'other', 'sent', '', 'render')`);
    expect(await summaryFor(day, db)).toEqual({ total: 3, failed: 1, byKind: { other: 3 } });
    const list = await listEmails(day, db);
    expect(list.total).toBe(3);
    expect(list.rows.map(r => r.recipients.length).sort()).toEqual([1, 1, 2]);
    await db.execute(sql`delete from email_log where sent_at >= ${at}`);
  });

  it('backfills rows written before 0061 into the emails they were (migration 0062), and leaves single rows alone', async () => {
    const at = new Date('2026-12-26T08:00:00Z'); const later = new Date('2026-12-26T09:00:00Z');
    const day = { from: new Date('2026-12-26T00:00:00Z'), to: new Date('2026-12-27T00:00:00Z') };
    const ins = (id: string, to: string, over: { at?: Date; subject?: string; result?: string; body?: string | null } = {}) =>
      db.execute(sql`insert into email_log (id, sent_at, to_address, role, subject, kind, result, error, runtime, body_id)
        values (${id}, ${over.at ?? at}, ${to}, 'to', ${over.subject ?? 'Daily Work Report'}, 'daily_report', ${over.result ?? 'sent'}, '', 'lambda:jobs', ${over.body ?? null})`);
    await ins('bbbbbbbbbbbbbbbbbbbbbbb1', 'a@example.com'); await ins('bbbbbbbbbbbbbbbbbbbbbbb2', 'b@example.com'); await ins('bbbbbbbbbbbbbbbbbbbbbbb3', 'c@example.com'); // one email, three people
    await ins('bbbbbbbbbbbbbbbbbbbbbbb4', 'd@example.com', { at: later }); // alone
    await ins('bbbbbbbbbbbbbbbbbbbbbbb5', 'e@example.com', { subject: 'Another subject' }); // same second, other subject: another email
    await ins('bbbbbbbbbbbbbbbbbbbbbbb6', 'f@example.com', { body: 'bodyone' }); await ins('bbbbbbbbbbbbbbbbbbbbbbb7', 'g@example.com', { body: 'bodytwo' }); // other messages: other emails
    expect((await listEmails(day, db)).total).toBe(7);
    await db.execute(sql.raw(readFileSync(new URL('../../../drizzle/0062_email_log_backfill_message_id.sql', import.meta.url), 'utf8')));
    const list = await listEmails(day, db);
    expect(list.total).toBe(5);
    expect(list.rows.find(r => r.recipients.length === 3)!.recipients.map(r => r.address)).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
    expect(list.rows.filter(r => r.recipients.length === 1)).toHaveLength(4);
    const ids = await db.execute(sql`select message_id from email_log where id in ('bbbbbbbbbbbbbbbbbbbbbbb4','bbbbbbbbbbbbbbbbbbbbbbb5')`);
    expect((ids as unknown as { rows: { message_id: string | null }[] }).rows.every(r => r.message_id === null)).toBe(true); // singles keep none
    await db.execute(sql.raw(readFileSync(new URL('../../../drizzle/0062_email_log_backfill_message_id.sql', import.meta.url), 'utf8'))); // safe to repeat
    expect((await listEmails(day, db)).total).toBe(5);
    await db.execute(sql`delete from email_log where sent_at >= ${at}`);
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
