/**
 * Comments on a visit (Postgres only; schema in src/db/schema/visitComments.ts, rules in src/utils/visitComments.ts).
 *
 *   commentsOf        a visit's comments, oldest first, the removed ones left out
 *   addComment        one new comment, with the screen's own id so a repeat of the same request answers with what it saved
 *   editComment       the text of a comment, stamped "edited"
 *   removeComment     hides a comment and keeps it, with who removed it
 *   countsFor         how many live comments each of these visits has, with who logged the visit (the route filters on that)
 *
 * Every function takes an optional `db` so a test can pass its own (PGlite); the server uses the app's connection. Nothing here
 * decides who may do what — the route does, with src/utils/visitComments.ts.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { isId } from '../ids.ts';
import { visitComments } from '../schema/visitComments.ts';
import { visits } from '../schema/customers.ts';
import type { LegacyBox } from '../../utils/visitComments.ts';

type Row = typeof visitComments.$inferSelect;

/** A stored comment as the route reads it (the route adds what the viewer may do with it). */
export type StoredComment = {
  id: string; visitId: string; authorId: string; authorName: string; authorRole: string; text: string;
  createdAt: string; editedAt: string | null; removedAt: string | null; legacy: LegacyBox;
};

const storedOf = (r: Row): StoredComment => ({
  id: r.id, visitId: r.visitId, authorId: r.authorId ?? '', authorName: r.authorName, authorRole: r.authorRole, text: r.body,
  createdAt: r.createdAt.toISOString(), editedAt: r.editedAt ? r.editedAt.toISOString() : null,
  removedAt: r.removedAt ? r.removedAt.toISOString() : null, legacy: r.legacy as LegacyBox
});

/** A visit's comments, oldest first, without the removed ones. */
export async function commentsOf(visitId: string, db?: Db): Promise<StoredComment[]> {
  if (!isId(visitId)) return [];
  const d = db ?? await appDb();
  const rows = await d.select().from(visitComments)
    .where(and(eq(visitComments.visitId, visitId), isNull(visitComments.removedAt)))
    .orderBy(asc(visitComments.createdAt), asc(visitComments.id));
  return rows.map(storedOf);
}

/** One comment of this visit (removed ones too), or null. */
export async function commentOf(visitId: string, commentId: string, db?: Db): Promise<StoredComment | null> {
  if (!isId(visitId) || !isId(commentId)) return null;
  const d = db ?? await appDb();
  const [row] = await d.select().from(visitComments).where(and(eq(visitComments.id, commentId), eq(visitComments.visitId, visitId)));
  return row ? storedOf(row) : null;
}

export type NewComment = {
  id: string;
  visitId: string;
  author: { id: string; name: string; role: string };
  text: string;
  legacy?: LegacyBox;
};

/**
 * Saves a comment. The screen makes the id, so a second try of the same request finds the first and answers with it
 * (`alreadySaved`) instead of adding another. An id that belongs to a different visit or author is not "the same request".
 */
export async function addComment(input: NewComment, db?: Db): Promise<{ comment: StoredComment; alreadySaved: boolean } | { conflict: true }> {
  const d = db ?? await appDb();
  const inserted = await d.insert(visitComments).values({
    id: input.id, visitId: input.visitId, authorId: input.author.id || null, authorName: input.author.name,
    authorRole: input.author.role, body: input.text, legacy: input.legacy ?? ''
  }).onConflictDoNothing({ target: visitComments.id }).returning();
  if (inserted[0]) return { comment: storedOf(inserted[0]), alreadySaved: false };
  const existing = await commentOf(input.visitId, input.id, d);
  if (existing && existing.authorId === (input.author.id || '') && existing.text === input.text) return { comment: existing, alreadySaved: true };
  return { conflict: true };
}

/** Changes a live comment's text and stamps it edited. null when there is no such live comment on this visit. */
export async function editComment(visitId: string, commentId: string, text: string, db?: Db): Promise<StoredComment | null> {
  if (!isId(visitId) || !isId(commentId)) return null;
  const d = db ?? await appDb();
  const [row] = await d.update(visitComments).set({ body: text, editedAt: new Date() })
    .where(and(eq(visitComments.id, commentId), eq(visitComments.visitId, visitId), isNull(visitComments.removedAt))).returning();
  return row ? storedOf(row) : null;
}

/** Hides a live comment and keeps who removed it. false when there is no such live comment on this visit. */
export async function removeComment(visitId: string, commentId: string, by: { id: string; name: string }, db?: Db): Promise<boolean> {
  if (!isId(visitId) || !isId(commentId)) return false;
  const d = db ?? await appDb();
  const rows = await d.update(visitComments).set({ removedAt: new Date(), removedById: by.id || null, removedByName: by.name })
    .where(and(eq(visitComments.id, commentId), eq(visitComments.visitId, visitId), isNull(visitComments.removedAt)))
    .returning({ id: visitComments.id });
  return rows.length > 0;
}

/** How many live comments each visit has, and who logged the visit — only visits with at least one comment come back. */
export async function countsFor(visitIds: string[], db?: Db): Promise<{ visitId: string; createdBy: string; count: number }[]> {
  const ids = visitIds.filter(isId);
  if (!ids.length) return [];
  const d = db ?? await appDb();
  const rows = await d.select({ visitId: visitComments.visitId, createdBy: visits.createdById, count: sql<number>`count(*)::int` })
    .from(visitComments).innerJoin(visits, eq(visits.id, visitComments.visitId))
    .where(and(inArray(visitComments.visitId, ids), isNull(visitComments.removedAt)))
    .groupBy(visitComments.visitId, visits.createdById);
  return rows.map((r) => ({ visitId: r.visitId, createdBy: r.createdBy ?? '', count: r.count }));
}
