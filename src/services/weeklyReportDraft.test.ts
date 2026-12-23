import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { ensureReport, finishDraft, logOf, reportById, saveSections, startDraft } from '../db/weeklyReports/index.ts';
import { runDraft } from './weeklyReportDraft.ts';
import type { ReportWriter, WriterResult } from './weeklyReportClaude.ts';
import { buildPrompt } from '../utils/weeklyReportAi.ts';
import { emptySections } from '../utils/weeklyReport.ts';
import { WEEK, hex, sampleFacts } from '../utils/weeklyReportFixtures.ts';

const JANE = hex(1);
const T0 = new Date('2026-12-17T20:00:00.000Z');
let client: PGlite, db: Db, n = 0;

const keyOf = (ref: string) => [...buildPrompt(sampleFacts()).keys.refs].find(([, r]) => r === ref)![0];
const good = () => ({
  accomplished: [{ text: 'Placed a tower at Bayside.', refs: [keyOf(`r:${hex(21)}`)], customer: null }],
  plan: [], activities: [], issues: [], ideas: [{ text: 'Offer a price match.' }]
});
const writerOf = (result: WriterResult | (() => WriterResult)): ReportWriter => ({ model: 'm', write: async () => (typeof result === 'function' ? result() : result) });
const usage = { input: 4000, output: 800, cacheRead: 1000, cacheWrite: 0 };

/** A report that is running a draft, ready for the job. */
async function running(token = 'tok', facts = sampleFacts()) {
  const week = { start: WEEK.start, end: WEEK.end };
  const { report } = await ensureReport({ userId: JANE, week: { ...week, start: `2026-${String(1 + ++n).padStart(2, '0')}-01`, end: `2026-${String(1 + n).padStart(2, '0')}-07` }, branch: 'Seattle', by: JANE, byName: 'Jane', now: T0 }, db);
  const started = (await startDraft({ id: report.id, token, facts, now: T0 }, db))!;
  return started;
}
const usageRows = () => db.select().from(schema.weeklyReportAiUsage);

describe('the draft job', () => {
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    await migrateDb(db, 'pglite:memory');
    await db.insert(schema.roles).values({ id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Rep' } as never);
    await db.insert(schema.users).values({ id: JANE, username: 'jane', passwordHash: 'x', role: 'sales_rep' } as never);
    useAppDbForTests(db);
  }, 60_000);
  afterAll(async () => { useAppDbForTests(null); await client?.close(); });
  beforeEach(async () => { await db.delete(schema.weeklyReportAiUsage); });

  it('writes the checked points, logs the cost and never the words', async () => {
    const r = await running();
    const out = await runDraft({ reportId: r.id, token: 'tok' }, { writer: writerOf({ ok: true, raw: good(), usage, model: 'm-1', ms: 4000 }), now: () => T0 });
    expect(out).toBe('ai');
    const after = (await reportById(r.id, db))!;
    expect(after).toMatchObject({ draftState: 'done', draftSource: 'ai' });
    expect(after.sections.accomplished[0]).toMatchObject({ text: 'Placed a tower at Bayside.', origin: 'ai', refs: [`r:${hex(21)}`] });
    expect(after.sections.ideas[0]).toMatchObject({ origin: 'ai', kept: false });
    const [row] = await usageRows();
    expect(row).toMatchObject({ outcome: 'ok', model: 'm-1', inputTokens: 4000, outputTokens: 800, cacheReadTokens: 1000, pointsKept: 2, pointsDropped: 0, ms: 4000 });
    expect(Number(row!.costUsd)).toBeGreaterThan(0);
    expect(JSON.stringify(row)).not.toMatch(/tower|price match/i);
    expect((await logOf(r.id, db)).some((l) => l.kind === 'drafted' && l.note === '2 kept, 0 dropped')).toBe(true);
  });

  it('does nothing for a job that no longer holds the draft', async () => {
    const r = await running('mine');
    const writer = writerOf(() => { throw new Error('must not be asked'); });
    expect(await runDraft({ reportId: r.id, token: 'someone-elses' }, { writer })).toBe('skipped');
    expect(await runDraft({ reportId: hex(404), token: 'mine' }, { writer })).toBe('skipped');
    await finishDraft({ id: r.id, token: 'mine', sections: emptySections(), state: 'done', source: 'ai', note: '', now: T0 }, db);
    expect(await runDraft({ reportId: r.id, token: 'mine' }, { writer })).toBe('skipped'); // already finished
  });

  it('falls back to the log under the headings when there is no writer, and says why', async () => {
    const r = await running();
    expect(await runDraft({ reportId: r.id, token: 'tok' }, { writer: null, now: () => T0 })).toBe('facts');
    const after = (await reportById(r.id, db))!;
    expect(after).toMatchObject({ draftState: 'failed', draftSource: 'facts' });
    expect(after.draftNote).toMatch(/isn’t set up/);
    expect(after.sections.accomplished.length).toBeGreaterThan(0);
    expect(after.sections.accomplished.every((p) => p.origin === 'facts' && p.refs.length > 0)).toBe(true);
    expect((await usageRows())[0]).toMatchObject({ outcome: 'no_key', costUsd: '0.000000' });
  });

  for (const outcome of ['timeout', 'refused', 'unreadable', 'failed'] as const) {
    it(`falls back to the log when the writer answers "${outcome}", and still records what it cost`, async () => {
      const r = await running();
      const out = await runDraft({ reportId: r.id, token: 'tok' }, { writer: writerOf({ ok: false, outcome, ms: 25_000, usage }), now: () => T0 });
      expect(out).toBe('facts');
      const after = (await reportById(r.id, db))!;
      expect(after).toMatchObject({ draftState: 'failed', draftSource: 'facts' });
      expect(after.sections.accomplished.length).toBeGreaterThan(0);
      expect((await usageRows())[0]).toMatchObject({ outcome, inputTokens: 4000 });
      expect((await logOf(r.id, db)).some((l) => l.kind === 'draft_failed' && l.note === outcome)).toBe(true);
    });
  }

  it('falls back when every point the writer wrote cites something it was not given', async () => {
    const r = await running();
    const forged = { accomplished: [{ text: 'A huge order.', refs: ['V999'], customer: null }], plan: [], activities: [], issues: [], ideas: [] };
    expect(await runDraft({ reportId: r.id, token: 'tok' }, { writer: writerOf({ ok: true, raw: forged, usage, model: 'm', ms: 1 }), now: () => T0 })).toBe('facts');
    const after = (await reportById(r.id, db))!;
    expect(JSON.stringify(after.sections)).not.toContain('huge order');
    expect(after.draftNote).toMatch(/nothing it could stand behind/);
    expect((await usageRows())[0]).toMatchObject({ outcome: 'unreadable', pointsDropped: 1 });
  });

  it('is content with an empty answer for a week with nothing in it', async () => {
    const quiet = sampleFacts();
    quiet.visits = []; quiet.resources = []; quiet.lostSales = []; quiet.numbers.visitsTotal = 0;
    const r = await running('tok', quiet);
    const empty = { accomplished: [], plan: [], activities: [], issues: [], ideas: [] };
    expect(await runDraft({ reportId: r.id, token: 'tok' }, { writer: writerOf({ ok: true, raw: empty, usage, model: 'm', ms: 1 }), now: () => T0 })).toBe('ai');
    expect((await reportById(r.id, db))).toMatchObject({ draftState: 'done', draftSource: 'ai' });
  });

  it('keeps what the rep wrote and what they deleted through a refresh', async () => {
    const r = await running();
    // The rep wrote a point of their own and deleted the writer's earlier one before this refresh.
    const mine = { id: 'mine', text: 'My own note.', refs: [], origin: 'rep' as const };
    await finishDraft({ id: r.id, token: 'tok', sections: { ...emptySections(), plan: [mine] }, state: 'done', source: 'ai', note: '', now: T0 }, db);
    const saved = (await reportById(r.id, db))!;
    await saveSections({ id: r.id, expectedUpdatedAt: saved.updatedAt, sections: saved.sections, dismissed: [], now: new Date(T0.getTime() + 1000) }, db);
    await startDraft({ id: r.id, token: 'second', facts: sampleFacts(), now: new Date(T0.getTime() + 2000) }, db);
    await runDraft({ reportId: r.id, token: 'second' }, { writer: writerOf({ ok: true, raw: good(), usage, model: 'm', ms: 1 }), now: () => T0 });
    const after = (await reportById(r.id, db))!;
    expect(after.sections.plan.map((p) => p.text)).toEqual(['My own note.']);
    expect(after.sections.accomplished).toHaveLength(1);
  });

  it('a draft with no facts finishes as failed instead of hanging', async () => {
    const week = { start: '2026-03-01', end: '2026-03-07' };
    const { report } = await ensureReport({ userId: JANE, week, branch: 'Seattle', by: JANE, byName: 'Jane', now: T0 }, db);
    await db.update(schema.weeklyReports).set({ draftState: 'running', draftToken: 'nofacts', draftStartedAt: T0 }).where(
      (await import('drizzle-orm')).eq(schema.weeklyReports.id, report.id));
    expect(await runDraft({ reportId: report.id, token: 'nofacts' }, { writer: null })).toBe('facts');
    expect((await reportById(report.id, db))!.draftState).toBe('failed');
  });
});
