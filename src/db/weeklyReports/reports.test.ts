// The Weekly Report's rows on an in-memory Postgres: one per person per week, saves only against what the screen read, one send claim,
// the draft job writes only while it holds its token, reopen, read once, the log, the AI's cost and the reminder claims.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import {
  addLog, claimReminder, claimSend, draftsForWeek, ensureReport, finishDraft, finishSend, logOf, markRead, recordUsage, releaseReminder, releaseSend, reopen,
  reportById, reportFor, reportsForWeek, saveSections, startDraft, usageBetween
} from './index.ts';
import { emptySections } from '../../utils/weeklyReport.ts';
import { DRAFT_STALE_MS, emptyFacts, SEND_CLAIM_MS } from '../../utils/weeklyReport.ts';
import { hex, WEEK } from '../../utils/weeklyReportFixtures.ts';

const jane = hex(0xa1), sam = hex(0xa2);
const T0 = new Date('2026-12-17T10:00:00.000Z');
const at = (s: number) => new Date(T0.getTime() + s * 1000);

describe('weekly report rows', () => {
  let client: PGlite, db: Db;
  const facts = () => emptyFacts(WEEK, { id: jane, name: 'Jane' }, 'Seattle');
  const sections = (text = 'A point') => ({ ...emptySections(), plan: [{ id: 'p1', text, refs: [], origin: 'rep' as const }] });

  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    await db.insert(schema.roles).values({ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Rep' } as never);
    await db.insert(schema.users).values([{ id: jane, username: 'jane', passwordHash: 'x', role: 'sales_rep' }, { id: sam, username: 'sam', passwordHash: 'x', role: 'sales_rep' }] as never);
  }, 60_000);
  afterAll(async () => { await client?.close(); });

  it('makes one report per person per week, however many times it is opened at once', async () => {
    const opens = await Promise.all([1, 2, 3].map(() => ensureReport({ userId: jane, week: WEEK, branch: 'Seattle', by: jane, byName: 'Jane', now: T0 }, db)));
    expect(opens.filter((o) => o.created)).toHaveLength(1);
    expect(new Set(opens.map((o) => o.report.id)).size).toBe(1);
    const r = opens[0]!.report;
    expect(r).toMatchObject({ userId: jane, weekStart: WEEK.start, weekEnd: WEEK.end, branch: 'Seattle', status: 'draft', draftState: 'none', sentAt: null, readAt: null });
    expect(r.sections).toEqual(emptySections());
    expect(r.facts).toBeNull();
    expect((await logOf(r.id, db)).map((l) => l.kind)).toEqual(['created']);
    expect((await reportFor(jane, WEEK.start, db))!.id).toBe(r.id);
    expect(await reportFor(sam, WEEK.start, db)).toBeNull();
    expect(await reportById(hex(0xdead), db)).toBeNull();
  });

  it('saves only against what the screen read: a second save from an older read is stale', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    const one = await saveSections({ id: r.id, expectedUpdatedAt: r.updatedAt, sections: sections('First'), dismissed: ['x'], now: at(10) }, db);
    expect(one.result).toBe('ok');
    const stale = await saveSections({ id: r.id, expectedUpdatedAt: r.updatedAt, sections: sections('Second, from the old read'), dismissed: [], now: at(11) }, db);
    expect(stale.result).toBe('stale');
    const now = (await reportById(r.id, db))!;
    expect(now.sections.plan[0]!.text).toBe('First');
    expect(now.dismissed).toEqual(['x']);
    expect(await saveSections({ id: hex(0xdead), expectedUpdatedAt: at(0), sections: sections(), dismissed: [], now: at(12) }, db)).toEqual({ result: 'missing' });
  });

  it('a draft job writes its answer only while it still holds the token', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    const started = await startDraft({ id: r.id, token: 'tok1', facts: facts(), now: at(20) }, db);
    expect(started).toMatchObject({ draftState: 'running', draftToken: 'tok1' });
    expect(started!.facts?.person.name).toBe('Jane');
    await startDraft({ id: r.id, token: 'tok2', facts: facts(), now: at(21) }, db); // a Refresh replaced it
    expect(await finishDraft({ id: r.id, token: 'tok1', sections: sections('From the old job'), state: 'done', source: 'ai', note: '', now: at(22) }, db)).toBe(false);
    expect((await reportById(r.id, db))!.sections.plan[0]!.text).toBe('First');
    expect(await finishDraft({ id: r.id, token: 'tok2', sections: sections('From the new job'), state: 'done', source: 'ai', note: 'ok', now: at(23) }, db)).toBe(true);
    expect(await finishDraft({ id: r.id, token: 'tok2', sections: sections('Twice'), state: 'done', source: 'ai', note: '', now: at(24) }, db)).toBe(false); // no longer running
    expect(await reportById(r.id, db)).toMatchObject({ draftState: 'done', draftSource: 'ai', draftNote: 'ok' });
  });

  it('refuses a save while a draft is being written or an email is going out, and lets it through once those are stale', async () => {
    const r = (await ensureReport({ userId: sam, week: { ...WEEK, start: '2026-12-20', end: '2026-12-26' }, branch: 'Seattle', by: sam, byName: 'Sam', now: at(200) }, db)).report;
    const running = (await startDraft({ id: r.id, token: 'a', facts: facts(), now: at(201) }, db))!;
    expect((await saveSections({ id: r.id, expectedUpdatedAt: running.updatedAt, sections: sections('During'), dismissed: [], now: at(202) }, db)).result).toBe('drafting');
    const afterStale = new Date(at(201).getTime() + DRAFT_STALE_MS + 1000); // the job died: the draft no longer blocks
    const ok = await saveSections({ id: r.id, expectedUpdatedAt: running.updatedAt, sections: sections('After'), dismissed: [], now: afterStale }, db);
    expect(ok.result).toBe('ok');
    const settled = (await reportById(r.id, db))!;
    await finishDraft({ id: r.id, token: 'a', sections: sections('Never'), state: 'done', source: 'ai', note: '', now: afterStale }, db); // still 'running' in the row, so it still lands
    expect(await claimSend(r.id, at(300), db)).toBe(true);
    expect(await startDraft({ id: r.id, token: 'b', facts: facts(), now: at(301) }, db)).toBeNull(); // no draft over a send in flight
    const now = (await reportById(r.id, db))!;
    expect((await saveSections({ id: r.id, expectedUpdatedAt: now.updatedAt, sections: sections('Mid-send'), dismissed: [], now: at(302) }, db)).result).toBe('sending');
    expect(settled.sections.plan[0]!.text).toBe('After');
    await releaseSend(r.id, db);
    expect((await saveSections({ id: r.id, expectedUpdatedAt: now.updatedAt, sections: sections('After send'), dismissed: [], now: at(303) }, db)).result).toBe('ok');
  });

  it('lets exactly one send claim win, releases it, and takes over a claim that went stale', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    const claims = await Promise.all([1, 2, 3, 4].map(() => claimSend(r.id, at(30), db)));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await claimSend(r.id, at(31), db)).toBe(false);
    await releaseSend(r.id, db);
    expect(await claimSend(r.id, at(32), db)).toBe(true);
    expect(await claimSend(r.id, new Date(at(32).getTime() + SEND_CLAIM_MS - 1), db)).toBe(false);
    expect(await claimSend(r.id, new Date(at(32).getTime() + SEND_CLAIM_MS + 1000), db)).toBe(true); // the first sender died
  });

  it('freezes a sent report, refuses to claim or save it, and reads it once', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    const sent = await finishSend({ id: r.id, sentAt: at(40), late: true, recipients: { to: { id: sam, name: 'Sam', email: 'sam@example.com' }, cc: { id: jane, name: 'Jane', email: 'jane@example.com' } }, facts: facts(), sections: sections('Final') }, db);
    expect(sent).toMatchObject({ status: 'sent', sentLate: true, sendingAt: null, readAt: null });
    expect(sent!.recipients.to?.email).toBe('sam@example.com');
    expect(await finishSend({ id: r.id, sentAt: at(41), late: false, recipients: {}, facts: facts(), sections: sections('Again') }, db)).toBeNull();
    expect(await claimSend(r.id, at(42), db)).toBe(false);
    expect((await saveSections({ id: r.id, expectedUpdatedAt: sent!.updatedAt, sections: sections('Edit'), dismissed: [], now: at(43) }, db)).result).toBe('sent');
    expect(await startDraft({ id: r.id, token: 't', facts: facts(), now: at(44) }, db)).toBeNull();
    expect(await markRead(r.id, at(50), db)).toBe(true);
    expect(await markRead(r.id, at(51), db)).toBe(false);
    expect((await reportById(r.id, db))!.readAt!.getTime()).toBe(at(50).getTime());
  });

  it('reopens only a sent report, keeps its words, counts it, and forgets the read', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    const open = await reopen(r.id, at(60), db);
    expect(open).toMatchObject({ status: 'draft', sentAt: null, sentLate: false, readAt: null, reopenedCount: 1, draftState: 'none' });
    expect(open!.sections.plan[0]!.text).toBe('Final');
    expect(await reopen(r.id, at(61), db)).toBeNull(); // already a draft
    expect(await markRead(r.id, at(62), db)).toBe(false); // nothing to read while it is a draft
    await finishSend({ id: r.id, sentAt: at(63), late: false, recipients: {}, facts: facts(), sections: open!.sections }, db);
    expect((await reopen(r.id, at(64), db))!.reopenedCount).toBe(2);
  });

  it('keeps an append-only log', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    await addLog({ reportId: r.id, kind: 'reopened', byId: jane, byName: 'Jane', note: 'x'.repeat(500), at: at(70) }, db);
    await addLog({ reportId: r.id, kind: 'read', byId: sam, byName: 'Sam' }, db);
    const log = await logOf(r.id, db);
    expect(log.map((l) => l.kind)).toEqual(expect.arrayContaining(['created', 'reopened', 'read']));
    expect(log.find((l) => l.kind === 'reopened')!.note).toHaveLength(300);
  });

  it('lists a week for some people, or for everyone, and the drafts still open', async () => {
    const other = await ensureReport({ userId: sam, week: WEEK, branch: 'Seattle', by: sam, byName: 'Sam', now: at(80) }, db);
    expect((await reportsForWeek(WEEK.start, [sam], db)).map((x) => x.id)).toEqual([other.report.id]);
    expect(await reportsForWeek(WEEK.start, [], db)).toEqual([]);
    expect(await reportsForWeek(WEEK.start, '*', db)).toHaveLength(2);
    expect(await reportsForWeek('2020-01-05', '*', db)).toEqual([]);
    expect((await draftsForWeek(WEEK.start, db)).map((x) => x.userId).sort()).toEqual([jane, sam].sort());
  });

  it('adds up what the drafts cost, with no text anywhere', async () => {
    const r = (await reportFor(jane, WEEK.start, db))!;
    await recordUsage({ reportId: r.id, userId: jane, model: 'm', inputTokens: 1000, outputTokens: 400, cacheReadTokens: 50, costUsd: 0.0123, ms: 9000, outcome: 'ok', pointsKept: 7, pointsDropped: 1 }, at(90), db);
    await recordUsage({ reportId: r.id, userId: jane, model: 'm', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, ms: 25000, outcome: 'timeout', pointsKept: 0, pointsDropped: 0 }, at(91), db);
    const total = await usageBetween(at(0), at(1000), db);
    expect(total).toEqual({ drafts: 2, costUsd: 0.0123, inputTokens: 1000, outputTokens: 400 });
    expect(await usageBetween(at(2000), at(3000), db)).toEqual({ drafts: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 });
    const columns = Object.keys((await db.select().from(schema.weeklyReportAiUsage))[0]!);
    expect(columns.some((c) => /text|prompt|note|body/i.test(c))).toBe(false);
  });

  it('claims a reminder once per person, week and kind, and lets it be released', async () => {
    expect(await claimReminder(jane, WEEK.start, 'rep_saturday', at(100), db)).toBe(true);
    expect(await claimReminder(jane, WEEK.start, 'rep_saturday', at(101), db)).toBe(false);
    expect(await claimReminder(jane, WEEK.start, 'manager_monday', at(102), db)).toBe(true);
    expect(await claimReminder(jane, '2026-12-20', 'rep_saturday', at(103), db)).toBe(true);
    await releaseReminder(jane, WEEK.start, 'rep_saturday', db);
    expect(await claimReminder(jane, WEEK.start, 'rep_saturday', at(104), db)).toBe(true);
  });

  it('refuses a user pointing "Reports to" at themselves, and clears it when that person is deleted', async () => {
    const refused = await db.update(schema.users).set({ reportsToId: jane }).where(eq(schema.users.id, jane)).then(() => '', (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ''}`);
    expect(refused).toMatch(/users_reports_to_not_self/);
    await db.update(schema.users).set({ reportsToId: sam }).where(eq(schema.users.id, jane));
    expect((await db.select().from(schema.users).where(eq(schema.users.id, jane)))[0]!.reportsToId).toBe(sam);
    await db.delete(schema.weeklyReports).where(eq(schema.weeklyReports.userId, sam));
    await db.delete(schema.users).where(eq(schema.users.id, sam));
    expect((await db.select().from(schema.users).where(eq(schema.users.id, jane)))[0]!.reportsToId).toBeNull();
  });
});
