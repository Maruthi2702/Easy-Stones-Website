/**
 * The Email log's data layer (rules: src/utils/emailLog.ts; tables `email_log` and `email_log_bodies`, Postgres only).
 * `recordEmails` is the only writer (called by `sendEmail`); the screen's routes only read; the retention job only deletes:
 * messages after 30 days (`clearBodiesOlderThan`), rows after a year (`deleteOlderThan`).
 */
import { and, count, desc, eq, gte, ilike, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { newId } from '../ids.ts';
import { emailLog, emailLogBodies } from '../schema/emailLog.ts';
import type { BodyState, EmailLogResult, KeptBody } from '../../utils/emailLog.ts';

export type NewEmailRow = {
  toAddress: string; role: 'to' | 'cc'; subject: string; kind: string; result: EmailLogResult; error: string; runtime: string; sentAt?: Date;
  /** Left out = 'none'. 'kept' only with a `body` to write (`recordEmails` sets it). */
  bodyState?: BodyState;
};
export type EmailRow = Omit<NewEmailRow, 'bodyState'> & { id: string; sentAt: Date; bodyId: string | null; bodyState: string };

/**
 * Appends one row per recipient, and the email's message once when there is one (shared by its rows through `body_id`), in
 * one transaction so a row never points at a message that wasn't written.
 */
export async function recordEmails(rows: NewEmailRow[], now: Date = new Date(), db?: Db, body: KeptBody | null = null): Promise<number> {
  if (!rows.length) return 0;
  const d = db ?? await appDb();
  const sentAt = rows[0].sentAt ?? now;
  const bodyId = body ? newId() : null;
  await d.transaction(async (tx) => {
    if (body && bodyId) await tx.insert(emailLogBodies).values({ id: bodyId, sentAt, html: body.html, text: body.text, truncated: body.truncated });
    await tx.insert(emailLog).values(rows.map(r => ({
      id: newId(), ...r, sentAt: r.sentAt ?? now, bodyId,
      bodyState: bodyId ? 'kept' as const : (r.bodyState === 'withheld' ? 'withheld' as const : 'none' as const)
    })));
  });
  return rows.length;
}

export type EmailQuery = {
  /** Half-open: from ≤ sentAt < to. */
  from?: Date; to?: Date;
  kind?: string; result?: string;
  /** Matches the address or the subject, case ignored. */
  q?: string;
  limit?: number; offset?: number;
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, c => `\\${c}`);

function where(q: EmailQuery, { withKind = true, withResult = true } = {}) {
  const conds = [
    q.from ? gte(emailLog.sentAt, q.from) : undefined,
    q.to ? lt(emailLog.sentAt, q.to) : undefined,
    withKind && q.kind ? eq(emailLog.kind, q.kind) : undefined,
    withResult && q.result ? eq(emailLog.result, q.result) : undefined,
    q.q?.trim() ? or(ilike(emailLog.toAddress, `%${escapeLike(q.q.trim())}%`), ilike(emailLog.subject, `%${escapeLike(q.q.trim())}%`)) : undefined
  ].filter(Boolean) as ReturnType<typeof eq>[];
  return conds.length ? and(...conds) : undefined;
}

/** One page of the log, newest first, with how many rows match in all. */
export async function listEmails(q: EmailQuery, db?: Db): Promise<{ rows: EmailRow[]; total: number }> {
  const d = db ?? await appDb();
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  const offset = Math.max(q.offset ?? 0, 0);
  const w = where(q);
  const rows = await d.select().from(emailLog).where(w).orderBy(desc(emailLog.sentAt), desc(emailLog.id)).limit(limit).offset(offset);
  const [{ n }] = await d.select({ n: count() }).from(emailLog).where(w);
  return { rows: rows as EmailRow[], total: Number(n) };
}

export type EmailSummary = { total: number; failed: number; byKind: Record<string, number> };

/** The tiles: counts for the same day and search, whatever the Feature and Result filters say (a tile is itself a filter). */
export async function summaryFor(q: EmailQuery, db?: Db): Promise<EmailSummary> {
  const d = db ?? await appDb();
  const w = where(q, { withKind: false, withResult: false });
  const kinds = await d.select({ kind: emailLog.kind, n: count() }).from(emailLog).where(w).groupBy(emailLog.kind);
  const [failed] = await d.select({ n: count() }).from(emailLog).where(and(w, eq(emailLog.result, 'failed')));
  const byKind: Record<string, number> = {};
  let total = 0;
  for (const k of kinds as { kind: string; n: number }[]) { byKind[k.kind] = Number(k.n); total += Number(k.n); }
  return { total, failed: Number(failed?.n ?? 0), byKind };
}

export type EmailDetail = { row: EmailRow; body: { html: string; text: string; truncated: boolean } | null };

/** One row with its message, if the message is still kept; null when there is no such row. */
export async function getEmail(id: string, db?: Db): Promise<EmailDetail | null> {
  const d = db ?? await appDb();
  const [found] = await d.select({ row: emailLog, body: emailLogBodies }).from(emailLog)
    .leftJoin(emailLogBodies, eq(emailLogBodies.id, emailLog.bodyId)).where(eq(emailLog.id, id)).limit(1);
  if (!found) return null;
  const body = found.body ? { html: found.body.html, text: found.body.text, truncated: found.body.truncated } : null;
  return { row: found.row as EmailRow, body };
}

/** The 30-day rule for messages: deletes them; the rows stay (and read as "cleared"). */
export async function clearBodiesOlderThan(cutoff: Date, db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const gone = await d.delete(emailLogBodies).where(lt(emailLogBodies.sentAt, cutoff)).returning({ id: emailLogBodies.id });
  return gone.length;
}

/** For tests: how many messages are kept. */
export async function countBodies(db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const [r] = await d.select({ n: sql<number>`count(*)::int` }).from(emailLogBodies);
  return Number(r?.n ?? 0);
}

/** The one-year rule. */
export async function deleteOlderThan(cutoff: Date, db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const gone = await d.delete(emailLog).where(lt(emailLog.sentAt, cutoff)).returning({ id: emailLog.id });
  return gone.length;
}

/** For tests: how many rows there are. */
export async function countRows(db?: Db): Promise<number> {
  const d = db ?? await appDb();
  const [r] = await d.select({ n: sql<number>`count(*)::int` }).from(emailLog);
  return Number(r?.n ?? 0);
}
