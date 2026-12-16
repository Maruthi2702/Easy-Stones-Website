// Visit comments on an in-memory Postgres: the thread, a repeat of the same add, edit, remove, the counts, and the migration's
// one-time copy of the old Manager / Headquarters boxes.
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { addComment, commentsOf, commentOf, editComment, removeComment, countsFor } from './index.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CUSTOMER = hex(1);
const VISIT_A = hex(10), VISIT_B = hex(11), VISIT_C = hex(12);
const REP = hex(50), BOSS = hex(51);
const me = { id: BOSS, name: 'Maria Lopez', role: 'Seattle · Manager' };

describe('visit comments data layer', () => {
  let client: PGlite, db: Db;
  const run = (sqlText: string) => client.exec(sqlText);

  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    // Visits need a customer and a day; the test cares about neither, so the other tables' links are switched off for the setup.
    await run(`SET session_replication_role = replica;
      INSERT INTO visits (id, customer_id, position, visit_date, created_at, created_by_id, manager_comment, headquarters_comment) VALUES
        ('${VISIT_A}', '${CUSTOMER}', 1, '2026-12-15', '2026-12-15 09:00:00', '${REP}', '', ''),
        ('${VISIT_B}', '${CUSTOMER}', 2, '2026-12-15', '2026-12-15 09:00:00', '${REP}', '', ''),
        ('${VISIT_C}', '${CUSTOMER}', 3, '2026-12-15', '2026-12-15 09:00:00', '${BOSS}', '', '');`);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('saves a comment with the name and role as they were, and lists it', async () => {
    const saved = await addComment({ id: hex(100), visitId: VISIT_A, author: me, text: 'Good visit.' }, db);
    expect('comment' in saved && saved.comment).toMatchObject({ id: hex(100), visitId: VISIT_A, authorId: BOSS, authorName: 'Maria Lopez', authorRole: 'Seattle · Manager', text: 'Good visit.', editedAt: null, removedAt: null, legacy: '' });
    expect('alreadySaved' in saved && saved.alreadySaved).toBe(false);
    expect((await commentsOf(VISIT_A, db)).map((c) => c.text)).toEqual(['Good visit.']);
    expect(await commentsOf(VISIT_B, db)).toEqual([]);
  });

  it('answers a repeat of the same add with the saved one, never a second', async () => {
    const again = await addComment({ id: hex(100), visitId: VISIT_A, author: me, text: 'Good visit.' }, db);
    expect('alreadySaved' in again && again.alreadySaved).toBe(true);
    expect(await commentsOf(VISIT_A, db)).toHaveLength(1);
  });

  it('refuses an id that is already someone else\'s comment or says something else', async () => {
    expect(await addComment({ id: hex(100), visitId: VISIT_A, author: { ...me, id: REP }, text: 'Good visit.' }, db)).toEqual({ conflict: true });
    expect(await addComment({ id: hex(100), visitId: VISIT_A, author: me, text: 'Different words' }, db)).toEqual({ conflict: true });
    expect(await addComment({ id: hex(100), visitId: VISIT_B, author: me, text: 'Good visit.' }, db)).toEqual({ conflict: true });
    expect(await commentsOf(VISIT_A, db)).toHaveLength(1);
  });

  it('lists oldest first', async () => {
    await addComment({ id: hex(101), visitId: VISIT_A, author: { id: REP, name: 'Dan', role: 'Headquarters' }, text: 'second' }, db);
    await addComment({ id: hex(102), visitId: VISIT_A, author: me, text: 'third' }, db);
    expect((await commentsOf(VISIT_A, db)).map((c) => c.text)).toEqual(['Good visit.', 'second', 'third']);
  });

  it('edits the text and stamps it edited; an unknown or removed comment is null', async () => {
    const edited = await editComment(VISIT_A, hex(101), 'second, fixed', db);
    expect(edited).toMatchObject({ text: 'second, fixed' });
    expect(edited?.editedAt).toBeTruthy();
    expect(await editComment(VISIT_B, hex(101), 'wrong visit', db)).toBeNull();
    expect(await editComment(VISIT_A, hex(999), 'nobody', db)).toBeNull();
    expect(await editComment(VISIT_A, 'nope', 'bad id', db)).toBeNull();
  });

  it('hides a removed comment but keeps it, with who removed it', async () => {
    expect(await removeComment(VISIT_A, hex(102), { id: BOSS, name: 'Maria Lopez' }, db)).toBe(true);
    expect((await commentsOf(VISIT_A, db)).map((c) => c.id)).toEqual([hex(100), hex(101)]);
    const kept = await commentOf(VISIT_A, hex(102), db);
    expect(kept?.removedAt).toBeTruthy();
    expect(await removeComment(VISIT_A, hex(102), { id: BOSS, name: 'Maria Lopez' }, db)).toBe(false);
    expect(await editComment(VISIT_A, hex(102), 'revived?', db)).toBeNull();
    const [row] = (await client.query<{ removed_by_name: string }>(`select removed_by_name from visit_comments where id = '${hex(102)}'`)).rows;
    expect(row.removed_by_name).toBe('Maria Lopez');
  });

  it('counts live comments per visit with who logged each visit, leaving out visits with none', async () => {
    await addComment({ id: hex(110), visitId: VISIT_C, author: me, text: 'on the boss\'s own visit' }, db);
    const counts = await countsFor([VISIT_A, VISIT_B, VISIT_C, 'bad-id'], db);
    expect(counts.sort((a, b) => a.visitId.localeCompare(b.visitId))).toEqual([
      { visitId: VISIT_A, createdBy: REP, count: 2 },
      { visitId: VISIT_C, createdBy: BOSS, count: 1 }
    ]);
    expect(await countsFor([], db)).toEqual([]);
  });

  it('goes away with its visit', async () => {
    // The setup switched the links off (and a cascade is a link); switch them on again for the real rule.
    await run(`SET session_replication_role = origin; DELETE FROM visits WHERE id = '${VISIT_C}'; SET session_replication_role = replica;`);
    expect(await commentsOf(VISIT_C, db)).toEqual([]);
  });

  it('the migration copies each non-empty old box once, first on its visit, and leaves the old columns alone', async () => {
    const V1 = hex(20), V2 = hex(21), V3 = hex(22);
    await run(`INSERT INTO visits (id, customer_id, position, visit_date, created_at, manager_comment, headquarters_comment) VALUES
      ('${V1}', '${CUSTOMER}', 10, '2026-12-01', '2026-12-01 09:00:00', '  Call back Monday  ', 'HQ approved the display'),
      ('${V2}', '${CUSTOMER}', 11, '2026-12-01', '2026-12-01 09:00:00', '', 'Only HQ wrote'),
      ('${V3}', '${CUSTOMER}', 12, '2026-12-01', '2026-12-01 09:00:00', E' \\n ', '')`);
    // Run the migration's data step (the two INSERTs after the table is made) as it ships.
    const sqlText = readFileSync('drizzle/0052_visit_comments.sql', 'utf8');
    const copy = sqlText.slice(sqlText.indexOf('INSERT INTO'));
    await run(copy.replaceAll('--> statement-breakpoint', ''));
    // A live comment written after the migration sorts after the migrated ones.
    await addComment({ id: hex(120), visitId: V1, author: me, text: 'new' }, db);

    const v1 = await commentsOf(V1, db);
    expect(v1.map((c) => [c.legacy, c.authorName, c.authorRole, c.text])).toEqual([
      ['manager', 'Manager', 'Earlier comment · name not recorded', 'Call back Monday'],
      ['headquarters', 'Headquarters', 'Earlier comment · name not recorded', 'HQ approved the display'],
      ['', 'Maria Lopez', 'Seattle · Manager', 'new']
    ]);
    expect(v1[0].authorId).toBe('');
    expect((await commentsOf(V2, db)).map((c) => c.authorName)).toEqual(['Headquarters']);
    expect(await commentsOf(V3, db)).toEqual([]);
    const ids = (await client.query<{ id: string }>(`select id from visit_comments where legacy <> ''`)).rows.map((r) => r.id);
    expect(ids.every((id) => /^[0-9a-f]{24}$/.test(id))).toBe(true);
    const [still] = (await client.query<{ manager_comment: string }>(`select manager_comment from visits where id = '${V1}'`)).rows;
    expect(still.manager_comment).toBe('  Call back Monday  ');
  });
});
