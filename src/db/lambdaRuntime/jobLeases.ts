/**
 * Job leases (src/db/schema/lambdaRuntime.ts). A scheduled job takes its lease before it runs, so
 * overlapping invocations never do the same work twice; a run that crashes simply lets the lease run out.
 */
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { appDb } from '../appDb.ts';
import { jobLeases } from '../schema/lambdaRuntime.ts';

export type JobLease = typeof jobLeases.$inferSelect;

/**
 * Takes the lease for `name` for `ttlMs`, or answers false when another run holds it and it hasn't run out.
 * One atomic statement: the row is created, or taken over only when its lease has ended.
 */
export async function acquireLease(name: string, holder: string, ttlMs: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const until = new Date(Date.now() + ttlMs);
  const now = new Date();
  const rows = await d.insert(jobLeases).values({ name, holder, leasedUntil: until, lastStartedAt: now, runs: 1 })
    .onConflictDoUpdate({
      target: jobLeases.name,
      set: { holder, leasedUntil: until, lastStartedAt: now, lastOk: null, runs: sql`${jobLeases.runs} + 1` },
      setWhere: sql`${jobLeases.leasedUntil} <= now()`
    })
    .returning({ name: jobLeases.name });
  return rows.length === 1;
}

/** Ends the run: releases the lease (only if this holder still has it) and records how it went. */
export async function finishLease(name: string, holder: string, outcome: { ok: boolean; note?: string }, db?: Db): Promise<void> {
  const d = db ?? await appDb();
  await d.update(jobLeases)
    .set({ leasedUntil: new Date(0), lastFinishedAt: new Date(), lastOk: outcome.ok, lastNote: (outcome.note ?? '').slice(0, 500) })
    .where(sql`${jobLeases.name} = ${name} and ${jobLeases.holder} = ${holder}`);
}

/** Pushes the lease further out for a long run (only for the current holder); false when it was lost. */
export async function extendLease(name: string, holder: string, ttlMs: number, db?: Db): Promise<boolean> {
  const d = db ?? await appDb();
  const rows = await d.update(jobLeases).set({ leasedUntil: new Date(Date.now() + ttlMs) })
    .where(sql`${jobLeases.name} = ${name} and ${jobLeases.holder} = ${holder} and ${jobLeases.leasedUntil} > now()`)
    .returning({ name: jobLeases.name });
  return rows.length === 1;
}

export async function leaseOf(name: string, db?: Db): Promise<JobLease | undefined> {
  const d = db ?? await appDb();
  return (await d.select().from(jobLeases).where(eq(jobLeases.name, name)))[0];
}

/** Every job and how it last went (alarms and the Admin screen). */
export async function allLeases(db?: Db): Promise<JobLease[]> {
  const d = db ?? await appDb();
  return d.select().from(jobLeases).orderBy(jobLeases.name);
}
