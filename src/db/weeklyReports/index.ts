/**
 * The Weekly Report's data layer (rules: src/utils/weeklyReport.ts; tables in src/db/schema/weeklyReport.ts, Postgres only).
 *
 * Every write that changes a report is one statement with its condition inside it, so two tabs, a double tap or a job that
 * finishes late can never overwrite each other:
 *   save          only a draft, only against the `updated_at` the screen read (else 'stale' → 409)
 *   claimSend     only a draft nobody is already sending (a claim goes stale after SEND_CLAIM_MS, so a send that died is retried)
 *   finishDraft   only while the job still holds the draft token
 *   reopen        only a sent report
 * Times are set by the app in whole milliseconds (never `now()`), because that is what a save is compared against.
 */
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { newId } from '../ids.ts';
import { weeklyReportAiUsage, weeklyReportLog, weeklyReportReminders, weeklyReports } from '../schema/weeklyReport.ts';
import { DRAFT_STALE_MS, SEND_CLAIM_MS } from '../../utils/weeklyReport.ts';
import type { Facts, Sections, Week } from '../../utils/weeklyReport.ts';
import { readSections } from '../../utils/weeklyReportPoints.ts';

export type Recipient = { id: string; name: string; email: string };
export type Recipients = { to?: Recipient; cc?: Recipient };

export type Report = {
  id: string; userId: string; weekStart: string; weekEnd: string; branch: string;
  status: 'draft' | 'sent';
  sections: Sections; dismissed: string[]; facts: Facts | null;
  draftState: 'none' | 'running' | 'done' | 'failed'; draftStartedAt: Date | null; draftToken: string; draftSource: string; draftNote: string;
  recipients: Recipients; sentAt: Date | null; sentLate: boolean; sendingAt: Date | null; readAt: Date | null; reopenedCount: number;
  createdAt: Date; updatedAt: Date;
};

type Row = typeof weeklyReports.$inferSelect;
const asFacts = (raw: unknown): Facts | null => (raw && typeof raw === 'object' && (raw as Facts).version === 1 ? (raw as Facts) : null);
export const toReport = (r: Row): Report => ({
  id: r.id, userId: r.userId, weekStart: r.weekStart, weekEnd: r.weekEnd, branch: r.branch,
  status: r.status === 'sent' ? 'sent' : 'draft',
  sections: readSections(r.sections), dismissed: Array.isArray(r.dismissed) ? (r.dismissed as unknown[]).filter((x): x is string => typeof x === 'string') : [],
  facts: asFacts(r.facts),
  draftState: (['running', 'done', 'failed'] as const).find((s) => s === r.draftState) ?? 'none',
  draftStartedAt: r.draftStartedAt, draftToken: r.draftToken, draftSource: r.draftSource, draftNote: r.draftNote,
  recipients: (r.recipients && typeof r.recipients === 'object' ? r.recipients : {}) as Recipients,
  sentAt: r.sentAt, sentLate: r.sentLate, sendingAt: r.sendingAt, readAt: r.readAt, reopenedCount: r.reopenedCount,
  createdAt: r.createdAt, updatedAt: r.updatedAt
});

const whole = (d: Date) => new Date(Math.floor(d.getTime()));

export async function reportById(id: string, db?: Db): Promise<Report | null> {
  const d = db ?? await appDb();
  const [row] = await d.select().from(weeklyReports).where(eq(weeklyReports.id, id)).limit(1);
  return row ? toReport(row) : null;
}

export async function reportFor(userId: string, weekStart: string, db?: Db): Promise<Report | null> {
  const d = db ?? await appDb();
  const [row] = await d.select().from(weeklyReports).where(and(eq(weeklyReports.userId, userId), eq(weeklyReports.weekStart, weekStart))).limit(1);
  return row ? toReport(row) : null;
}

/** The person's report for the week, made empty the first time it is opened (the unique index makes a race harmless). */
export async function ensureReport(input: { userId: string; week: Week; branch: string; by: string; byName: string; now: Date }, db?: Db): Promise<{ report: Report; created: boolean }> {
  const d = db ?? await appDb();
  const at = whole(input.now);
  const id = newId();
  const inserted = await d.insert(weeklyReports).values({ id, userId: input.userId, weekStart: input.week.start, weekEnd: input.week.end, branch: input.branch, createdAt: at, updatedAt: at })
    .onConflictDoNothing({ target: [weeklyReports.userId, weeklyReports.weekStart] }).returning({ id: weeklyReports.id });
  const report = (await reportFor(input.userId, input.week.start, d))!;
  if (inserted.length) await addLog({ reportId: report.id, kind: 'created', byId: input.by, byName: input.byName, at }, d);
  return { report, created: inserted.length > 0 };
}

/**
 * The rep's save. 'stale' = it changed since the screen read it (409), 'sent' = it was sent meanwhile (409), 'drafting' = a draft is
 * being written (the job would overwrite the save), 'sending' = the email is going out (a save now would be in neither the email
 * nor the frozen copy), 'missing' = no such report. `sections` and `dismissed` are already cleaned (applyEdit).
 */
export type SaveResult = { result: 'ok'; report: Report } | { result: 'stale' | 'sent' | 'drafting' | 'sending' | 'missing' };
export async function saveSections(input: { id: string; expectedUpdatedAt: Date; sections: Sections; dismissed: string[]; now: Date }, db?: Db): Promise<SaveResult> {
  const d = db ?? await appDb();
  const at = whole(input.now);
  const sendStale = new Date(at.getTime() - SEND_CLAIM_MS);
  const draftStale = new Date(at.getTime() - DRAFT_STALE_MS);
  const rows = await d.update(weeklyReports).set({ sections: input.sections, dismissed: input.dismissed, updatedAt: at })
    .where(and(
      eq(weeklyReports.id, input.id), eq(weeklyReports.status, 'draft'), eq(weeklyReports.updatedAt, whole(input.expectedUpdatedAt)),
      or(isNull(weeklyReports.sendingAt), lt(weeklyReports.sendingAt, sendStale)),
      or(ne(weeklyReports.draftState, 'running'), isNull(weeklyReports.draftStartedAt), lt(weeklyReports.draftStartedAt, draftStale))
    )).returning();
  if (rows[0]) return { result: 'ok', report: toReport(rows[0]) };
  const now = await reportById(input.id, d);
  if (!now) return { result: 'missing' };
  if (now.status === 'sent') return { result: 'sent' };
  if (now.updatedAt.getTime() !== whole(input.expectedUpdatedAt).getTime()) return { result: 'stale' };
  if (now.sendingAt && now.sendingAt > sendStale) return { result: 'sending' };
  return { result: 'drafting' };
}

/** A draft starts: the facts it will be written from are kept, and the job holds `token`. */
export async function startDraft(input: { id: string; token: string; facts: Facts; now: Date }, db?: Db): Promise<Report | null> {
  const d = db ?? await appDb();
  const at = whole(input.now);
  const rows = await d.update(weeklyReports)
    .set({ facts: input.facts, draftState: 'running', draftToken: input.token, draftStartedAt: at, draftSource: '', draftNote: '', updatedAt: at })
    .where(and(eq(weeklyReports.id, input.id), eq(weeklyReports.status, 'draft'),
      or(isNull(weeklyReports.sendingAt), lt(weeklyReports.sendingAt, new Date(at.getTime() - SEND_CLAIM_MS))))).returning();
  return rows[0] ? toReport(rows[0]) : null;
}

/** The job's answer: written only while it still holds the token (a newer Refresh, or a stale-draft fallback, wins otherwise). */
export async function finishDraft(input: { id: string; token: string; sections: Sections; state: 'done' | 'failed'; source: 'ai' | 'facts'; note: string; now: Date }, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(weeklyReports)
    .set({ sections: input.sections, draftState: input.state, draftSource: input.source, draftNote: input.note.slice(0, 200), updatedAt: whole(input.now) })
    .where(and(eq(weeklyReports.id, input.id), eq(weeklyReports.status, 'draft'), eq(weeklyReports.draftState, 'running'), eq(weeklyReports.draftToken, input.token)))
    .returning({ id: weeklyReports.id });
  return rows.length > 0;
}

/** Takes the right to send: true for exactly one caller until the send finishes or its claim goes stale. */
export async function claimSend(id: string, now: Date, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const stale = new Date(now.getTime() - SEND_CLAIM_MS);
  const rows = await d.update(weeklyReports).set({ sendingAt: whole(now) })
    .where(and(eq(weeklyReports.id, id), eq(weeklyReports.status, 'draft'), or(isNull(weeklyReports.sendingAt), lt(weeklyReports.sendingAt, stale))))
    .returning({ id: weeklyReports.id });
  return rows.length > 0;
}

export async function releaseSend(id: string, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.update(weeklyReports).set({ sendingAt: null }).where(and(eq(weeklyReports.id, id), eq(weeklyReports.status, 'draft')));
}

/** The email went: freeze the report (facts, who it went to, when, whether late). */
export async function finishSend(input: { id: string; sentAt: Date; late: boolean; recipients: Recipients; facts: Facts; sections: Sections }, db?: Db): Promise<Report | null> {
  const d = db ?? await appDb();
  const rows = await d.update(weeklyReports)
    .set({ status: 'sent', sentAt: whole(input.sentAt), sentLate: input.late, recipients: input.recipients, facts: input.facts, sections: input.sections, sendingAt: null, readAt: null, updatedAt: whole(input.sentAt) })
    .where(and(eq(weeklyReports.id, input.id), eq(weeklyReports.status, 'draft'))).returning();
  return rows[0] ? toReport(rows[0]) : null;
}

/** A sent report goes back to a draft. Its words and facts stay; the next send is an "Updated" copy. */
export async function reopen(id: string, now: Date, db?: Db): Promise<Report | null> {
  const d = db ?? await appDb();
  const rows = await d.update(weeklyReports)
    .set({ status: 'draft', sentAt: null, sentLate: false, readAt: null, sendingAt: null, draftState: 'none', reopenedCount: sql`${weeklyReports.reopenedCount} + 1`, updatedAt: whole(now) })
    .where(and(eq(weeklyReports.id, id), eq(weeklyReports.status, 'sent'))).returning();
  return rows[0] ? toReport(rows[0]) : null;
}

/** First time the "Reports to" person opens a sent report: true only that once. */
export async function markRead(id: string, now: Date, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(weeklyReports).set({ readAt: whole(now) })
    .where(and(eq(weeklyReports.id, id), eq(weeklyReports.status, 'sent'), isNull(weeklyReports.readAt))).returning({ id: weeklyReports.id });
  return rows.length > 0;
}

/** Every report for a week for these people (the manager's table). */
export async function reportsForWeek(weekStart: string, userIds: readonly string[] | '*', db?: Db): Promise<Report[]> {
  const d = db ?? await appDb();
  if (userIds !== '*' && !userIds.length) return [];
  const rows = await d.select().from(weeklyReports)
    .where(userIds === '*' ? eq(weeklyReports.weekStart, weekStart) : and(eq(weeklyReports.weekStart, weekStart), inArray(weeklyReports.userId, [...userIds])));
  return rows.map(toReport);
}

/** Reports from a past week that are still drafts, for the Saturday reminder. */
export async function draftsForWeek(weekStart: string, db?: Db): Promise<Report[]> {
  const d = db ?? await appDb();
  return (await d.select().from(weeklyReports).where(and(eq(weeklyReports.weekStart, weekStart), eq(weeklyReports.status, 'draft')))).map(toReport);
}

// ── The log and the AI's cost ────────────────────────────────────────────

export type LogKind = 'created' | 'draft' | 'drafted' | 'draft_failed' | 'refreshed' | 'sent' | 'updated_copy' | 'reopened' | 'read';
export async function addLog(input: { reportId: string; kind: LogKind; byId?: string; byName?: string; note?: string; at?: Date }, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.insert(weeklyReportLog).values({ id: newId(), reportId: input.reportId, kind: input.kind, byId: input.byId ?? '', byName: input.byName ?? '', note: (input.note ?? '').slice(0, 300), at: whole(input.at ?? new Date()) });
}

export type LogLine = { id: string; at: Date; kind: string; byName: string; note: string };
export async function logOf(reportId: string, db?: Db): Promise<LogLine[]> {
  const d = db ?? await appDb();
  const rows = await d.select().from(weeklyReportLog).where(eq(weeklyReportLog.reportId, reportId)).orderBy(asc(weeklyReportLog.at), asc(weeklyReportLog.id));
  return rows.map((r) => ({ id: r.id, at: r.at, kind: r.kind, byName: r.byName, note: r.note }));
}

export type Usage = { reportId: string; userId: string; model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; costUsd: number; ms: number; outcome: 'ok' | 'timeout' | 'refused' | 'unreadable' | 'failed' | 'no_key'; pointsKept: number; pointsDropped: number };
export async function recordUsage(u: Usage, now: Date = new Date(), db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.insert(weeklyReportAiUsage).values({ id: newId(), ...u, costUsd: u.costUsd.toFixed(6), at: whole(now) });
}

/** What the drafts cost in a range (for an admin's answer to "what does this feature cost?"). */
export async function usageBetween(from: Date, to: Date, db?: Db) {
  const d = db ?? await appDb();
  const [r] = await d.select({
    drafts: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${weeklyReportAiUsage.costUsd}), 0)::text`,
    input: sql<number>`coalesce(sum(${weeklyReportAiUsage.inputTokens}), 0)::int`, output: sql<number>`coalesce(sum(${weeklyReportAiUsage.outputTokens}), 0)::int`
  }).from(weeklyReportAiUsage).where(and(gte(weeklyReportAiUsage.at, from), lt(weeklyReportAiUsage.at, to)));
  return { drafts: Number(r?.drafts ?? 0), costUsd: Number(r?.cost ?? 0), inputTokens: Number(r?.input ?? 0), outputTokens: Number(r?.output ?? 0) };
}

// ── Reminders (built, and off until the owner says) ──────────────────────

/** True the first time for this person, week and kind; false on every later try. Claim before sending. */
export async function claimReminder(userId: string, weekStart: string, kind: 'rep_saturday' | 'manager_monday', now: Date = new Date(), db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.insert(weeklyReportReminders).values({ userId, weekStart, kind, claimedAt: whole(now) }).onConflictDoNothing().returning({ k: weeklyReportReminders.kind });
  return rows.length > 0;
}

export async function releaseReminder(userId: string, weekStart: string, kind: 'rep_saturday' | 'manager_monday', db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.delete(weeklyReportReminders).where(and(eq(weeklyReportReminders.userId, userId), eq(weeklyReportReminders.weekStart, weekStart), eq(weeklyReportReminders.kind, kind)));
}
