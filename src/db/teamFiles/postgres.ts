/**
 * Team Files on Postgres, answering in MongoDB's shape. A save builds the record as Mongoose would hold it (same defaults,
 * trimming and checks), then makes its row with the copy's own builder (teamFileRowOf), so it writes what a re-copy would.
 * `createdAt` was saved as text with no zone (the branch's wall clock); the row keeps it as a time read as UTC, and the
 * record gives the same text back.
 */
import { and, desc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { teamFiles } from '../schema/misc.ts';
import { users } from '../schema/reference.ts';
import { teamFileRowOf } from '../copy/miscRows.ts';
import { isId } from '../ids.ts';
import type { Loose } from '../../types/records.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Row = typeof teamFiles.$inferSelect;

const wall = (d: Date) => d.toISOString().replace(/Z$/, '');
const orUndef = <T>(v: T | null): T | undefined => (v == null ? undefined : v);

/** What Mongoose does with a bad id: the route answers 500 either way. */
function castId(id: unknown): string {
  if (!isId(id)) throw new Error(`Cast to ObjectId failed for value "${String(id)}"`);
  return String(id).toLowerCase();
}

type Who = Map<string, { username: string; displayName: string }>;
type Shape = { content?: boolean; thumbnail?: boolean };

/** A person as Mongoose's populate gives them (null when the account is gone, undefined when never set). */
const personOf = (id: string | null, who: Who) => (id ? (who.has(id) ? { _id: id, ...who.get(id)! } : null) : undefined);

function docOf(r: Row, who: Who, shape: Shape = { content: false, thumbnail: true }): Loose {
  return {
    _id: r.id, name: r.name, type: r.type, ...(shape.content ? { content: r.content } : {}), ...(shape.thumbnail === false ? {} : { thumbnail: r.thumbnail }),
    contentType: r.contentType, isFolder: r.isFolder, parentId: r.parentId ?? null, uploadedBy: personOf(r.uploadedBy, who),
    size: orUndef(r.size), scope: r.scope, pinned: r.pinned, pinnedAt: orUndef(r.pinnedAt), pinnedBy: orUndef(r.pinnedBy), updatedBy: personOf(r.updatedBy, who),
    updatedAt: orUndef(r.updatedAt), createdAt: wall(r.createdAt), __v: 0
  };
}
/** The saved record with `uploadedBy` and `updatedBy` still ids, as `save()` returns it. */
const bare = (r: Row): Loose => ({ ...docOf(r, new Map(), { content: true }), uploadedBy: orUndef(r.uploadedBy), updatedBy: orUndef(r.updatedBy) });

async function people(db: Db | Tx, rows: Row[]): Promise<Who> {
  const ids = [...new Set(rows.flatMap(r => [r.uploadedBy, r.updatedBy]).filter((x): x is string => !!x))];
  if (!ids.length) return new Map();
  const found = await (db as Db).select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).where(inArray(users.id, ids));
  return new Map(found.map(u => [u.id, { username: u.username, displayName: u.displayName }]));
}

export async function list(db: Db, parentId: string | null): Promise<Loose[]> {
  const where = parentId ? eq(teamFiles.parentId, castId(parentId)) : isNull(teamFiles.parentId);
  const rows = await db.select().from(teamFiles).where(where).orderBy(desc(teamFiles.isFolder), desc(teamFiles.createdAt), desc(teamFiles.id));
  const who = await people(db, rows);
  return rows.map(r => docOf(r, who));
}

export async function get(db: Db, id: string): Promise<Loose | null> {
  const [r] = await db.select().from(teamFiles).where(eq(teamFiles.id, castId(id)));
  return r ? docOf(r, await people(db, [r]), { content: true }) : null;
}

/** The checks Mongoose's schema makes on a save: a name, and content unless it's a folder. */
function checked(doc: Loose): Loose {
  const out = { ...doc };
  if (typeof out.name === 'string') out.name = out.name.trim();
  const problems: string[] = [];
  if (!out.name) problems.push('name: Path `name` is required.');
  if (!out.isFolder && !out.content) problems.push('content: Path `content` is required.');
  if (!out.type) problems.push('type: Path `type` is required.');
  if (problems.length) throw new Error(`SalesDashboardResource validation failed: ${problems.join(', ')}`);
  return out;
}

export async function create(db: Db, fields: Loose, _id: string): Promise<Loose> {
  const doc = checked({ type: 'file', content: '', thumbnail: '', contentType: 'application/octet-stream', isFolder: false, parentId: null, pinned: false, ...fields, _id });
  if (doc.parentId) doc.parentId = castId(doc.parentId);
  if (doc.uploadedBy) doc.uploadedBy = castId(doc.uploadedBy);
  const row = teamFileRowOf(doc, []);
  if (!row) throw new Error('That item can’t be stored: it has no id.');
  await db.insert(teamFiles).values(row);
  const [saved] = await db.select().from(teamFiles).where(eq(teamFiles.id, _id));
  return docOf(saved, await people(db, [saved]), { content: true });
}

export async function update(db: Db, id: string, patch: Loose): Promise<Loose | null> {
  return db.transaction(async tx => {
    const [found] = await tx.select().from(teamFiles).where(eq(teamFiles.id, castId(id))).for('update');
    if (!found) return null;
    const next = { ...patch };
    if (next.parentId) next.parentId = castId(next.parentId);
    if (next.uploadedBy) next.uploadedBy = castId(next.uploadedBy);
    // Rebuild the row from the record as it stands plus the change; the text createdAt goes back in as it was written.
    const doc = checked({ ...bare(found), ...next });
    const row = teamFileRowOf(doc, []);
    if (!row) throw new Error('That item can’t be stored: it has no id.');
    const { id: _id, createdAt: _created, ...columns } = row;
    await tx.update(teamFiles).set(columns).where(eq(teamFiles.id, found.id));
    const [saved] = await tx.select().from(teamFiles).where(eq(teamFiles.id, found.id));
    return bare(saved);
  });
}

export async function removeTree(db: Db, id: string): Promise<string[]> {
  return db.transaction(async tx => {
    const [item] = await tx.select().from(teamFiles).where(eq(teamFiles.id, castId(id))).for('update');
    if (!item) return [];
    const doomed: Row[] = [item];
    const seen = new Set([item.id]);
    let frontier = item.isFolder ? [item.id] : [];
    while (frontier.length) {
      const children = await tx.select().from(teamFiles).where(inArray(teamFiles.parentId, frontier));
      frontier = [];
      for (const c of children) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        doomed.push(c);
        if (c.isFolder) frontier.push(c.id);
      }
    }
    await tx.delete(teamFiles).where(inArray(teamFiles.id, doomed.map(d => d.id)));
    return doomed.filter(d => !d.isFolder && d.content).map(d => d.content);
  });
}

// The Team Files page's reads: no content and no thumbnail, who added / changed each item, and slim folder lists.
const slim: Shape = { content: false, thumbnail: false };
const present = async (db: Db, rows: Row[]): Promise<Loose[]> => { const who = await people(db, rows); return rows.map(r => docOf(r, who, slim)); };

export async function itemsIn(db: Db, parentId: string | null): Promise<Loose[]> {
  const where = parentId ? eq(teamFiles.parentId, castId(parentId)) : isNull(teamFiles.parentId);
  return present(db, await db.select().from(teamFiles).where(where).orderBy(desc(teamFiles.isFolder), desc(teamFiles.createdAt), desc(teamFiles.id)));
}

export async function folders(db: Db): Promise<{ _id: string; name: string; parentId: string | null; scope: string }[]> {
  const rows = await db.select({ id: teamFiles.id, name: teamFiles.name, parentId: teamFiles.parentId, scope: teamFiles.scope }).from(teamFiles).where(eq(teamFiles.isFolder, true));
  return rows.map(r => ({ _id: r.id, name: r.name, parentId: r.parentId ?? null, scope: r.scope }));
}

/** An item at the very top, or in one of the readable folders (`null` = no limit). */
const inReadable = (readable: string[] | null): SQL | undefined =>
  readable ? or(isNull(teamFiles.parentId), readable.length ? inArray(teamFiles.parentId, readable.map(castId)) : undefined) : undefined;

export async function fileCounts(db: Db, parentIds: string[] | null): Promise<[string | null, number][]> {
  const where = parentIds ? and(eq(teamFiles.isFolder, false), inArray(teamFiles.parentId, parentIds.map(castId))) : eq(teamFiles.isFolder, false);
  const rows = await db.select({ parentId: teamFiles.parentId, n: sql<number>`count(*)::int` }).from(teamFiles).where(where).groupBy(teamFiles.parentId);
  return rows.map(r => [r.parentId ?? null, r.n] as [string | null, number]);
}

/** LIKE treats % _ \ as its own; a search for "50%" means those characters. */
const likeOf = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

export async function search(db: Db, term: string, limit: number, readable: string[] | null = null): Promise<{ items: Loose[]; total: number }> {
  const where = and(ne(teamFiles.isFolder, true), sql`${teamFiles.name} ilike ${likeOf(term)}`, inReadable(readable));
  const rows = await db.select().from(teamFiles).where(where).orderBy(desc(teamFiles.createdAt), desc(teamFiles.id)).limit(limit);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(teamFiles).where(where);
  return { items: await present(db, rows), total: n };
}

export async function pinned(db: Db, limit: number, readable: string[] | null = null): Promise<Loose[]> {
  return present(db, await db.select().from(teamFiles).where(and(eq(teamFiles.pinned, true), ne(teamFiles.isFolder, true), inReadable(readable))).orderBy(desc(teamFiles.pinnedAt), desc(teamFiles.id)).limit(limit));
}

/** updatedAt is text in the screen's own ISO form; createdAt is a time, read back the same way (`wall`). */
const modifiedAt = sql`coalesce(${teamFiles.updatedAt}, to_char(${teamFiles.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS'))`;

export async function recent(db: Db, limit: number, readable: string[] | null = null): Promise<Loose[]> {
  return present(db, await db.select().from(teamFiles).where(and(ne(teamFiles.isFolder, true), inReadable(readable))).orderBy(desc(modifiedAt), desc(teamFiles.id)).limit(limit));
}

export async function subtree(db: Db, id: string): Promise<{ folders: string[]; files: { _id: string; content: string }[] }> {
  const foldersUnder: string[] = [];
  const files: { _id: string; content: string }[] = [];
  const seen = new Set([castId(id)]);
  let frontier = [...seen];
  while (frontier.length) {
    const children = await db.select({ id: teamFiles.id, isFolder: teamFiles.isFolder, content: teamFiles.content }).from(teamFiles).where(inArray(teamFiles.parentId, frontier));
    frontier = [];
    for (const c of children) {
      if (c.isFolder) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        foldersUnder.push(c.id);
        frontier.push(c.id);
      } else {
        files.push({ _id: c.id, content: c.content });
      }
    }
  }
  return { folders: foldersUnder, files };
}
