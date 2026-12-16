/**
 * Download receipts for audit: the requests and their progress (`card_receipt_audits`, migration 0049; Postgres only).
 * The plan is written once when the request is made; the background job claims a request with `claimAudit` (a lease, so
 * the Render sweeper and a Lambda run never write the same ZIP), marks each ZIP done with `partDone`, and the request is
 * `ready` once every ZIP is.
 */
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { appDb } from '../appDb.ts';
import type { Db } from '../copy/plan.ts';
import { cardReceiptAudits } from '../schema/cardsSuppliers.ts';
import type { AuditBank, AuditEntry, AuditRow, AuditStatus } from '../../utils/receiptAudit.ts';

export type AuditPartState = { n: number; files: number; bytes: number; name: string; key: string; zipBytes: number; doneAt: string | null };
export type AuditPlanStored = { entries: AuditEntry[]; rows: AuditRow[]; receipts: number; noFile: number };
export type AuditRecord = {
  id: string;
  requestedBy: string;
  requestedByName: string;
  from: string;
  to: string;
  bank: AuditBank;
  includeVoided: boolean;
  status: AuditStatus;
  parts: AuditPartState[];
  totalFiles: number;
  totalBytes: number;
  doneFiles: number;
  attempts: number;
  error: string;
  createdAt: Date;
  readyAt: Date | null;
  expiresAt: Date | null;
};

type Row = typeof cardReceiptAudits.$inferSelect;
const toRecord = (r: Row): AuditRecord => {
  const expired = r.status === 'ready' && r.expiresAt != null && r.expiresAt.getTime() <= Date.now();
  return {
    id: r.id, requestedBy: r.requestedBy, requestedByName: r.requestedByName, from: String(r.fromDay), to: String(r.toDay),
    bank: (r.bank || '') as AuditBank, includeVoided: r.includeVoided, status: (expired ? 'expired' : r.status) as AuditStatus,
    parts: (r.parts as AuditPartState[]) ?? [], totalFiles: r.totalFiles, totalBytes: Number(r.totalBytes), doneFiles: r.doneFiles,
    attempts: r.attempts, error: r.error, createdAt: r.createdAt, readyAt: r.readyAt ?? null, expiresAt: r.expiresAt ?? null
  };
};

export async function createAudit(input: {
  id: string; requestedBy: string; requestedByName: string; from: string; to: string; bank: AuditBank; includeVoided: boolean;
  plan: AuditPlanStored; parts: AuditPartState[]; totalFiles: number; totalBytes: number;
}, db?: Db): Promise<AuditRecord> {
  const d = db ?? await appDb();
  const done = input.parts.length === 0;
  const now = new Date();
  const [row] = await d.insert(cardReceiptAudits).values({
    id: input.id, requestedBy: input.requestedBy, requestedByName: input.requestedByName, fromDay: input.from, toDay: input.to,
    bank: input.bank, includeVoided: input.includeVoided, plan: input.plan, parts: input.parts, totalFiles: input.totalFiles,
    totalBytes: input.totalBytes, status: done ? 'ready' : 'queued',
    ...(done ? { readyAt: now, expiresAt: new Date(now.getTime() + 24 * 3600_000) } : {})
  }).returning();
  return toRecord(row!);
}

export async function getAudit(id: string, db?: Db): Promise<AuditRecord | null> {
  const d = db ?? await appDb();
  const [row] = await d.select().from(cardReceiptAudits).where(eq(cardReceiptAudits.id, id)).limit(1);
  return row ? toRecord(row) : null;
}

/** The plan (entries and index rows) of a request, for the job. */
export async function auditPlan(id: string, db?: Db): Promise<AuditPlanStored | null> {
  const d = db ?? await appDb();
  const [row] = await d.select({ plan: cardReceiptAudits.plan }).from(cardReceiptAudits).where(eq(cardReceiptAudits.id, id)).limit(1);
  return row ? (row.plan as AuditPlanStored) : null;
}

/** A person's requests of the last two days, newest first (the pop-up shows the one still going or still downloadable). */
export async function recentAudits(userId: string, since: Date, db?: Db): Promise<AuditRecord[]> {
  const d = db ?? await appDb();
  const rows = await d.select().from(cardReceiptAudits)
    .where(and(eq(cardReceiptAudits.requestedBy, userId), sql`${cardReceiptAudits.createdAt} >= ${since}`))
    .orderBy(desc(cardReceiptAudits.createdAt)).limit(10);
  return rows.map(toRecord);
}

/** Requests still to be written whose lease is free (the sweeper's list). */
export async function auditsWaiting(now: Date, db?: Db): Promise<string[]> {
  const d = db ?? await appDb();
  const rows = await d.select({ id: cardReceiptAudits.id }).from(cardReceiptAudits)
    .where(and(inArray(cardReceiptAudits.status, ['queued', 'working']), or(isNull(cardReceiptAudits.leaseUntil), lt(cardReceiptAudits.leaseUntil, now))))
    .orderBy(cardReceiptAudits.createdAt).limit(20);
  return rows.map((r) => r.id);
}

/**
 * Takes a request for `ms`. Answers the lease's generation (the try number: every claim adds one) when it was free and still to be
 * written, else null. Every later write of that run passes the generation, so a worker whose lease ran out and was taken over
 * can no longer finish, release or fail the new holder's work (review 2026-12-12, R3).
 */
export async function claimAuditLease(id: string, now: Date, ms: number, db?: Db): Promise<number | null> {
  const d = db ?? await appDb();
  const rows = await d.update(cardReceiptAudits)
    .set({ leaseUntil: new Date(now.getTime() + ms), status: 'working', attempts: sql`${cardReceiptAudits.attempts} + 1`, updatedAt: now })
    .where(and(eq(cardReceiptAudits.id, id), inArray(cardReceiptAudits.status, ['queued', 'working']),
      or(isNull(cardReceiptAudits.leaseUntil), lt(cardReceiptAudits.leaseUntil, now))))
    .returning({ attempts: cardReceiptAudits.attempts });
  return rows[0]?.attempts ?? null;
}

/** Takes a request for `ms`: true when it was free (or already ours to carry on) and still to be written. */
export async function claimAudit(id: string, now: Date, ms: number, db?: Db): Promise<boolean> {
  return (await claimAuditLease(id, now, ms, db)) !== null;
}

/** Only the run that holds generation `lease` (when given) may write; the rest of the predicate is the request itself. */
const heldBy = (id: string, lease?: number) => and(eq(cardReceiptAudits.id, id), lease === undefined ? undefined : and(eq(cardReceiptAudits.attempts, lease), eq(cardReceiptAudits.status, 'working')));

/** Pushes the lease on while a long ZIP is still being written. False when it is no longer this run's (taken over, finished or failed). */
export async function renewAudit(id: string, lease: number, now: Date, ms: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(cardReceiptAudits).set({ leaseUntil: new Date(now.getTime() + ms), updatedAt: now })
    .where(heldBy(id, lease)).returning({ id: cardReceiptAudits.id });
  return rows.length > 0;
}

/**
 * One ZIP written: its parts list, the files done so far, and `ready` (with the day it expires) when it was the last.
 * With `lease`, false (and nothing written) when the run no longer holds it.
 */
export async function partDone(id: string, parts: AuditPartState[], now: Date, keepMs: number, lease?: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const doneFiles = parts.filter((p) => p.doneAt).reduce((s, p) => s + p.files, 0);
  const all = parts.every((p) => p.doneAt);
  const rows = await d.update(cardReceiptAudits).set({
    parts, doneFiles, updatedAt: now,
    ...(all ? { status: 'ready', readyAt: now, expiresAt: new Date(now.getTime() + keepMs), leaseUntil: null, error: '' } : {})
  }).where(heldBy(id, lease)).returning({ id: cardReceiptAudits.id });
  return rows.length > 0;
}

/** Gives the lease back after a run that stopped early (out of time, or an error the next run may get past). False when it was no longer this run's. */
export async function releaseAudit(id: string, now: Date, error = '', lease?: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(cardReceiptAudits).set({ leaseUntil: null, updatedAt: now, ...(error ? { error } : {}) })
    .where(heldBy(id, lease)).returning({ id: cardReceiptAudits.id });
  return rows.length > 0;
}

/** Gives up on a request (too many tries). False when it was no longer this run's. */
export async function failAudit(id: string, now: Date, error: string, lease?: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(cardReceiptAudits).set({ status: 'failed', error, leaseUntil: null, updatedAt: now })
    .where(heldBy(id, lease)).returning({ id: cardReceiptAudits.id });
  return rows.length > 0;
}
