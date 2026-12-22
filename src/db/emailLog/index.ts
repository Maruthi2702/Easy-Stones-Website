/**
 * The Email log's data layer (rules: src/utils/emailLog.ts; tables `email_log` and `email_log_bodies`, Postgres only).
 * `recordEmails` is the only writer (called by `sendEmail`); the screen's routes only read; the retention job only deletes:
 * messages after 30 days (`clearBodiesOlderThan`), rows after a year (`deleteOlderThan`).
 */
import { and, desc, eq, gte, ilike, inArray, lt, or, sql } from 'drizzle-orm';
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
export type EmailRow = Omit<NewEmailRow, 'bodyState'> & { id: string; sentAt: Date; messageId: string | null; bodyId: string | null; bodyState: string };

/** What the screen counts and lists: one email, with everyone it went to. `id` is its first recipient's row (what opens it). */
export type LoggedMessage = {
  id: string; sentAt: Date; recipients: { address: string; role: 'to' | 'cc' }[];
  subject: string; kind: string; result: EmailLogResult; error: string; runtime: string; bodyState: string;
};

/** The one email these rows (all of one `message_id`, or one older row) make: To before Cc, then A–Z. */
export function messageOf(rows: EmailRow[]): LoggedMessage {
  const sorted = [...rows].sort((a, b) => (a.role === b.role ? a.toAddress.localeCompare(b.toAddress) : a.role === 'to' ? -1 : 1));
  const first = sorted[0];
  return {
    id: first.id, sentAt: first.sentAt, recipients: sorted.map(r => ({ address: r.toAddress, role: r.role })),
    subject: first.subject, kind: first.kind, result: first.result, error: first.error, runtime: first.runtime, bodyState: first.bodyState
  };
}

/** The email an `email_log` row belongs to: its `message_id`, or itself when written before the column. */
const MESSAGE = sql<string>`coalesce(${emailLog.messageId}, ${emailLog.id})`;

/**
 * Appends one email: one row per recipient, all sharing one `message_id`, and the email's message once when there is one
 * (shared by its rows through `body_id`), in one transaction so a row never points at a message that wasn't written.
 * **One call is one email** — never pass the rows of two emails together, they would be counted as one.
 */
export async function recordEmails(rows: NewEmailRow[], now: Date = new Date(), db?: Db, body: KeptBody | null = null): Promise<number> {
  if (!rows.length) return 0;
  const d = db ?? await appDb();
  const sentAt = rows[0].sentAt ?? now;
  const bodyId = body ? newId() : null;
  const messageId = newId();
  await d.transaction(async (tx) => {
    if (body && bodyId) await tx.insert(emailLogBodies).values({ id: bodyId, sentAt, html: body.html, text: body.text, truncated: body.truncated });
    await tx.insert(emailLog).values(rows.map(r => ({
      id: newId(), ...r, sentAt: r.sentAt ?? now, messageId, bodyId,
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

/** One page of the log — emails, newest first, each with everyone it went to — and how many emails match in all. */
export async function listEmails(q: EmailQuery, db?: Db): Promise<{ rows: LoggedMessage[]; total: number }> {
  const d = db ?? await appDb();
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  const offset = Math.max(q.offset ?? 0, 0);
  const w = where(q);
  // The page is chosen among emails (any recipient's row may be the one that matches a search), then every row of those emails is read.
  const page = await d.select({ mid: MESSAGE }).from(emailLog).where(w).groupBy(MESSAGE)
    .orderBy(desc(sql`max(${emailLog.sentAt})`), desc(MESSAGE)).limit(limit).offset(offset);
  const [{ n }] = await d.select({ n: sql<number>`count(distinct ${MESSAGE})::int` }).from(emailLog).where(w);
  const ids = (page as { mid: string }[]).map(r => r.mid);
  if (!ids.length) return { rows: [], total: Number(n) };
  const rows = await d.select().from(emailLog).where(inArray(MESSAGE, ids)) as EmailRow[];
  const byMessage = new Map<string, EmailRow[]>();
  for (const r of rows) {
    const key = r.messageId ?? r.id;
    byMessage.set(key, [...(byMessage.get(key) ?? []), r]);
  }
  return { rows: ids.map(id => messageOf(byMessage.get(id) ?? [])), total: Number(n) };
}

export type EmailSummary = { total: number; failed: number; byKind: Record<string, number> };

/** The tiles: counts of emails for the same day and search, whatever the Feature and Result filters say (a tile is itself a filter). */
export async function summaryFor(q: EmailQuery, db?: Db): Promise<EmailSummary> {
  const d = db ?? await appDb();
  const w = where(q, { withKind: false, withResult: false });
  const distinct = sql<number>`count(distinct ${MESSAGE})::int`;
  const kinds = await d.select({ kind: emailLog.kind, n: distinct }).from(emailLog).where(w).groupBy(emailLog.kind);
  const [failed] = await d.select({ n: distinct }).from(emailLog).where(and(w, eq(emailLog.result, 'failed')));
  const byKind: Record<string, number> = {};
  let total = 0;
  for (const k of kinds as { kind: string; n: number }[]) { byKind[k.kind] = Number(k.n); total += Number(k.n); }
  return { total, failed: Number(failed?.n ?? 0), byKind };
}

export type EmailDetail = { message: LoggedMessage; body: { html: string; text: string; truncated: boolean } | null };

/** One email (opened by any of its rows' ids) with its message, if the message is still kept; null when there is no such row. */
export async function getEmail(id: string, db?: Db): Promise<EmailDetail | null> {
  const d = db ?? await appDb();
  const [found] = await d.select({ row: emailLog, body: emailLogBodies }).from(emailLog)
    .leftJoin(emailLogBodies, eq(emailLogBodies.id, emailLog.bodyId)).where(eq(emailLog.id, id)).limit(1);
  if (!found) return null;
  const row = found.row as EmailRow;
  const rows = row.messageId ? await d.select().from(emailLog).where(eq(emailLog.messageId, row.messageId)) as EmailRow[] : [row];
  const body = found.body ? { html: found.body.html, text: found.body.text, truncated: found.body.truncated } : null;
  return { message: messageOf(rows), body };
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
