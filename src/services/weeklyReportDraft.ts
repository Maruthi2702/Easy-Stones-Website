import * as store from '../db/weeklyReports/index.ts';
import { createReportWriter } from './weeklyReportClaude.ts';
import type { ReportWriter } from './weeklyReportClaude.ts';
import { buildPrompt, cleanAiDraft, draftCostUsd } from '../utils/weeklyReportAi.ts';
import { factsDraft, hasContent, mergeRefresh, newPointId } from '../utils/weeklyReportPoints.ts';
import type { Sections } from '../utils/weeklyReport.ts';

/**
 * The background job behind "Draft with AI" / "Refresh from my log" (job `weekly-report-draft`, src/jobs/registry.ts; docs/WEEKLY_REPORT_RULES.md).
 *
 * The route has already built the week's facts and set the report `running` with a token (`startDraft`); this job holds that token
 * and writes its answer only while it still does (`finishDraft`), so a newer Refresh, or the page's stale-draft fallback, always wins.
 * Claude sees only this week's facts as fenced data and no tools; every point it writes is checked in code against the facts
 * (`cleanAiDraft`) and a point that cites a visit outside the week, or a customer not in its lines, is dropped. If Claude is not set
 * up, is slow, refuses or answers nonsense, the week's facts are written under the five headings by code instead — the rep
 * always has a report to work from. What was kept stays the rep's: `mergeRefresh` keeps points they wrote, reworded or kept, and
 * never brings back one they deleted.
 *
 * Usage is logged (tokens, cost, time, how many points were kept and dropped), never the words.
 */

export type DraftJobDeps = {
  writer?: ReportWriter | null;
  data?: Pick<typeof store, 'reportById' | 'finishDraft' | 'recordUsage' | 'addLog'>;
  now?: () => Date;
  makeId?: () => string;
};
export type DraftJobResult = 'skipped' | 'ai' | 'facts';

const NOTES = {
  no_key: 'The writer isn’t set up, so this is your week’s log under each heading.',
  timeout: 'The writer took too long, so this is your week’s log under each heading.',
  refused: 'The writer couldn’t draft this week, so this is your week’s log under each heading.',
  unreadable: 'The writer’s answer couldn’t be used, so this is your week’s log under each heading.',
  failed: 'The writer isn’t available right now, so this is your week’s log under each heading.',
  empty: 'The writer found nothing it could stand behind, so this is your week’s log under each heading.'
} as const;

export async function runDraft(
  { reportId, token }: { reportId: string; token: string },
  { writer = createReportWriter(), data = store, now = () => new Date(), makeId = newPointId }: DraftJobDeps = {}
): Promise<DraftJobResult> {
  const report = await data.reportById(reportId);
  if (!report || report.status !== 'draft' || report.draftState !== 'running' || report.draftToken !== token) return 'skipped';
  const facts = report.facts;
  if (!facts) {
    await data.finishDraft({ id: reportId, token, sections: report.sections, state: 'failed', source: 'facts', note: NOTES.failed, now: now() });
    await data.addLog({ reportId, kind: 'draft_failed', note: 'no facts' });
    return 'facts';
  }

  const fallback = (): Sections => factsDraft(facts, makeId);
  const finish = async (fresh: Sections, state: 'done' | 'failed', source: 'ai' | 'facts', note: string): Promise<boolean> => {
    // Read again just before writing: nothing can save into a running draft, but a Refresh that replaced this one must not be merged over.
    const latest = (await data.reportById(reportId)) ?? report;
    return data.finishDraft({ id: reportId, token, sections: mergeRefresh(latest.sections, fresh, latest.dismissed), state, source, note, now: now() });
  };

  if (!writer) {
    await data.recordUsage({ reportId, userId: report.userId, model: '', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0, ms: 0, outcome: 'no_key', pointsKept: 0, pointsDropped: 0 }, now());
    if (await finish(fallback(), 'failed', 'facts', NOTES.no_key)) await data.addLog({ reportId, kind: 'draft_failed', note: 'no_key' });
    return 'facts';
  }

  const prompt = buildPrompt(facts);
  const result = await writer.write(prompt);
  const usage = result.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const money = { inputTokens: usage.input + usage.cacheWrite, outputTokens: usage.output, cacheReadTokens: usage.cacheRead, costUsd: draftCostUsd(usage) };

  if (result.ok) {
    const cleaned = cleanAiDraft(result.raw, facts, prompt.keys, makeId);
    // A week with nothing in it has nothing to write about; an empty answer to a busy week is not an answer.
    const busy = facts.numbers.visitsTotal + facts.resources.length + facts.lostSales.length > 0;
    if (cleaned.kept === 0 && busy) {
      await data.recordUsage({ reportId, userId: report.userId, model: result.model, ...money, ms: result.ms, outcome: 'unreadable', pointsKept: 0, pointsDropped: cleaned.dropped }, now());
      if (await finish(fallback(), 'failed', 'facts', NOTES.empty)) await data.addLog({ reportId, kind: 'draft_failed', note: 'empty' });
      return 'facts';
    }
    await data.recordUsage({ reportId, userId: report.userId, model: result.model, ...money, ms: result.ms, outcome: 'ok', pointsKept: cleaned.kept, pointsDropped: cleaned.dropped }, now());
    // The facts-only draft still fills any section the writer left empty because the log has nothing to say there in its words.
    const sections = hasContent(cleaned.sections) ? cleaned.sections : fallback();
    if (await finish(sections, 'done', 'ai', '')) await data.addLog({ reportId, kind: 'drafted', note: `${cleaned.kept} kept, ${cleaned.dropped} dropped` });
    return 'ai';
  }

  await data.recordUsage({ reportId, userId: report.userId, model: writer.model, ...money, ms: result.ms, outcome: result.outcome, pointsKept: 0, pointsDropped: 0 }, now());
  if (await finish(fallback(), 'failed', 'facts', NOTES[result.outcome])) await data.addLog({ reportId, kind: 'draft_failed', note: result.outcome });
  return 'facts';
}
