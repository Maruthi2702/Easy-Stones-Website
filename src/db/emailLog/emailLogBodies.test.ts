import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { useAppDbForTests } from '../appDb.ts';
import { clearBodiesOlderThan, countBodies, countRows, getEmail, listEmails, recordEmails, type NewEmailRow } from './index.ts';

// The Email log's kept messages (2026-12-22, migration 0060): one message per email shared by its rows, written with the rows
// in one transaction, read only for one opened row, cleared after 30 days while the rows stay.
const row = (over: Partial<NewEmailRow> = {}): NewEmailRow => ({ toAddress: 'rep@example.com', role: 'to', subject: 'Hello', kind: 'daily_report', result: 'sent', error: '', runtime: 'lambda:jobs', ...over });
const SENT = new Date('2026-12-22T07:00:00Z');

describe('email log messages', () => {
  let client: PGlite; let db: Db;
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('keeps one message for an email to three people, and each row opens it', async () => {
    const html = '<p>Seattle submitted the Daily Report.</p>';
    await recordEmails([row({ toAddress: 'a@example.com' }), row({ toAddress: 'b@example.com' }), row({ toAddress: 'c@example.com', role: 'cc' })], SENT, db,
      { html, text: '', truncated: false });
    expect(await countBodies(db)).toBe(1);
    const { rows, total } = await listEmails({ q: '@example.com' }, db);
    expect(total).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recipients).toEqual([{ address: 'a@example.com', role: 'to' }, { address: 'b@example.com', role: 'to' }, { address: 'c@example.com', role: 'cc' }]);
    // Opened by the listed id, or by any other recipient's row: the same email and the same message.
    const cc = await client.query<{ id: string }>(`select id from email_log where to_address = 'c@example.com'`);
    for (const id of [rows[0]!.id, cc.rows[0]!.id]) {
      const found = await getEmail(id, db);
      expect(found?.message).toMatchObject({ id: rows[0]!.id, bodyState: 'kept', subject: 'Hello' });
      expect(found?.message.recipients).toHaveLength(3);
      expect(found?.body).toEqual({ html, text: '', truncated: false });
    }
  });

  it('keeps no message when none is handed in, and marks a withheld one', async () => {
    await recordEmails([row({ toAddress: 'plain@example.org' })], SENT, db);
    await recordEmails([row({ toAddress: 'invite@example.org', kind: 'account_setup', bodyState: 'withheld' })], SENT, db);
    const plain = (await listEmails({ q: 'plain@example.org' }, db)).rows[0]!;
    const invite = (await listEmails({ q: 'invite@example.org' }, db)).rows[0]!;
    expect(plain).toMatchObject({ bodyState: 'none' });
    expect(invite).toMatchObject({ bodyState: 'withheld' });
    expect((await getEmail(invite.id, db))?.body).toBeNull();
  });

  it('never marks a row kept without a message to point at', async () => {
    await recordEmails([row({ toAddress: 'claims@example.org', bodyState: 'kept' })], SENT, db);
    expect((await listEmails({ q: 'claims@example.org' }, db)).rows[0]).toMatchObject({ bodyState: 'none' });
  });

  it('keeps a too-big email as its words only', async () => {
    await recordEmails([row({ toAddress: 'big@example.org' })], SENT, db, { html: '', text: 'Just the words', truncated: true });
    const r = (await listEmails({ q: 'big@example.org' }, db)).rows[0]!;
    expect((await getEmail(r.id, db))?.body).toEqual({ html: '', text: 'Just the words', truncated: true });
  });

  it('writes nothing at all when a row is refused (no message left behind)', async () => {
    const bodies = await countBodies(db); const rows = await countRows(db);
    await expect(recordEmails([row({ toAddress: 'x@example.org' }), row({ result: 'bounced' as never })], SENT, db,
      { html: '<p>x</p>', text: '', truncated: false })).rejects.toThrow();
    expect(await countBodies(db)).toBe(bodies);
    expect(await countRows(db)).toBe(rows);
  });

  it('stores an unknown body state as none, and the table itself refuses one', async () => {
    await recordEmails([row({ toAddress: 'odd@example.org', bodyState: 'secret' as never })], SENT, db);
    expect((await listEmails({ q: 'odd@example.org' }, db)).rows[0]).toMatchObject({ bodyState: 'none' });
    await expect(client.query(`update email_log set body_state = 'secret' where to_address = 'odd@example.org'`)).rejects.toThrow(/email_log_body_state/);
  });

  it('answers null for a row that is not there', async () => {
    expect(await getEmail('0123456789abcdef01234567', db)).toBeNull();
  });

  it('clears messages older than the cutoff, keeps the rows, and leaves newer messages alone', async () => {
    await recordEmails([row({ toAddress: 'old@example.org', sentAt: new Date('2026-11-01T10:00:00Z') })], SENT, db, { html: '<p>old</p>', text: '', truncated: false });
    const old = (await listEmails({ q: 'old@example.org' }, db)).rows[0]!;
    const before = await countBodies(db); const rows = await countRows(db);
    expect(await clearBodiesOlderThan(new Date('2026-11-22T07:00:00Z'), db)).toBe(1);
    expect(await countBodies(db)).toBe(before - 1);
    expect(await countRows(db)).toBe(rows);
    const after = await getEmail(old.id, db);
    expect(after?.body).toBeNull();
    expect(after?.message).toMatchObject({ bodyState: 'kept', subject: 'Hello' }); // reads as "cleared"
    expect(await clearBodiesOlderThan(new Date('2026-11-22T07:00:00Z'), db)).toBe(0);
  });

  it('uses the app\'s own connection when none is handed in', async () => {
    useAppDbForTests(db);
    try {
      await recordEmails([row({ toAddress: 'default@example.org' })], SENT, undefined, { html: '<p>d</p>', text: '', truncated: false });
      const r = (await listEmails({ q: 'default@example.org' })).rows[0]!;
      expect((await getEmail(r.id))?.body?.html).toBe('<p>d</p>');
      expect(await countBodies()).toBeGreaterThan(0);
      expect(await clearBodiesOlderThan(new Date('2020-01-01T00:00:00Z'))).toBe(0);
    } finally { useAppDbForTests(null); }
  });
});
