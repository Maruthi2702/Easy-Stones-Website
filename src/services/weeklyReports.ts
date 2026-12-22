import { randomUUID } from 'node:crypto';
import * as store from '../db/weeklyReports/index.ts';
import type { Recipients, Report } from '../db/weeklyReports/index.ts';
import * as factsDb from '../db/weeklyReports/facts.ts';
import type { FactsPerson } from '../db/weeklyReports/facts.ts';
import * as staffData from '../db/staff/index.ts';
import { timeOffDays } from '../db/visitCadence/index.ts';
import { personWeeks } from './visitWeek.ts';
import { attachPermissions } from './rolePermissions.ts';
import { startBackground } from './backgroundJob.ts';
import { runDraft } from './weeklyReportDraft.ts';
import { buildWeeklyReportPdf } from './weeklyReportPdf.ts';
import { sendEmail } from './emailService.ts';
import { branchZone } from '../config/branches.ts';
import { displayNameOf } from '../utils/salesReps.ts';
import { workLocationsOf, inTeam } from '../utils/teamScope.ts';
import {
  DRAFT_STALE_MS, WEEKLY_REPORT, canSeeAllReports, canSeeTeamReports, canWriteWeeklyReport, currentWeek, dueInstant, factsSignature, isFutureWeek, isLate, isOnLeave,
  isWeekStart, mayReadReport, previousWeekOf, weekOf, readableBy, reasonProblem, standingOf, STANDING_LABEL, teamCounts, cleanReason, nextWeekOf
} from '../utils/weeklyReport.ts';
import type { Facts, Sections, Standing, Week } from '../utils/weeklyReport.ts';
import { applyEdit, factsDraft, hasContent, knownRefsOf, mergeRefresh } from '../utils/weeklyReportPoints.ts';
import { reportDoc, reportEmailHtml, reportSubject } from '../utils/weeklyReportEmail.ts';
import type { Loose } from '../types/records.ts';

/**
 * Everything the Weekly Report's routes do, in one place (docs/WEEKLY_REPORT_RULES.md): open a week, save, draft, send, reopen, and the
 * manager's team view. The routes only read the request and answer; the rules that must never be broken live here:
 *
 *   - A report is its owner's. Only the owner (the Write switch) opens a draft, saves, drafts, sends or reopens it. Anyone else sees
 *     a report only once it is SENT and only if the viewer's switches reach its owner — and otherwise it is a 404, never a 403.
 *   - Counts come from code (`buildFacts`), rebuilt every time the page opens a draft and frozen into the report when it is sent.
 *   - Send is one claim: a double tap, two tabs or a retry send one email. The report is frozen only after the email is accepted.
 *   - Nothing is overwritten: a save is checked against what the screen read, and not accepted while a draft is being written or an
 *     email is going out.
 */

export class ReportError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status; this.code = code; this.extra = extra;
  }
}
const notFound = () => new ReportError(404, 'not_found', 'That report isn’t here.');

export type Viewer = { id: string; name: string; email: string; permissions: string[]; doc: Loose };

export type Deps = {
  data?: typeof store;
  staff?: () => Promise<Loose[]>;
  facts?: (person: FactsPerson, week: Week, now: Date, staff: Loose[]) => Promise<Facts>;
  activity?: (userId: string, week: Week) => Promise<number>;
  timeOff?: (ids: string[], week: Week) => Promise<Map<string, Set<string>>>;
  start?: (payload: { reportId: string; token: string }) => Promise<void>;
  mail?: typeof sendEmail;
  pdf?: typeof buildWeeklyReportPdf;
  now?: () => Date;
  token?: () => string;
};

/** The staff list as this feature reads it: names, branches, who reports to whom, email, switches. */
export const loadStaff = async (): Promise<Loose[]> =>
  attachPermissions(await staffData.findUsers({}, { select: '_id role location assignedLocations displayName username email reportsToId isActive' }));

const idOf = (u: Loose) => String(u.id ?? u._id ?? '');
export const personOf = (u: Loose): FactsPerson => {
  const branch = workLocationsOf(u)[0] ?? '';
  return { id: idOf(u), name: displayNameOf(u), names: [displayNameOf(u), String(u.username || '')].filter(Boolean), branch, zone: branchZone(branch), doc: { ...u, _id: idOf(u) } };
};

export type ReportView = {
  id: string; userId: string; userName: string; branch: string; weekStart: string; weekEnd: string; status: 'draft' | 'sent';
  sections: Sections; dismissed: string[];
  draft: { state: Report['draftState']; source: string; note: string };
  sentAt: string | null; sentLate: boolean; readAt: string | null; reopenedCount: number; updatedAt: string; dueAt: string;
  recipients: { to: { name: string; email: string } | null; cc: { name: string; email: string } | null };
  standing: Standing;
};

const stale = (r: Report, now: Date) => r.draftState === 'running' && (!r.draftStartedAt || now.getTime() - r.draftStartedAt.getTime() > DRAFT_STALE_MS);

export function createWeeklyReports({
  data = store,
  staff = loadStaff,
  facts: factsFor = (person, week, now, list) => factsDb.buildFacts(person, week, now, {
    staff: list,
    nextWeekList: async (p, next, at) => {
      // The visit schedule asked on the first day of next week, so "overdue" is as it will stand when the week starts.
      const [pw] = await personWeeks([p.doc], new Date(Math.max(at.getTime(), Date.parse(`${next.start}T12:00:00Z`))));
      return (pw?.items ?? []).filter((i) => i.status !== 'done').map((i) => ({ ref: `c:${i.customerId}`, customerId: i.customerId, dueOn: i.dueOn, daysOverdue: i.daysOverdue, level: i.level }));
    }
  }),
  activity = (id, week) => factsDb.activityCount(id, week),
  timeOff = (ids, week) => timeOffDays(ids, week),
  start = async ({ reportId, token }) => { await startBackground('weekly-report-draft', { reportId, token, runId: reportId }, () => runDraft({ reportId, token })); },
  mail = sendEmail,
  pdf = buildWeeklyReportPdf,
  now = () => new Date(),
  token = () => randomUUID()
}: Deps = {}) {
  const who = (list: Loose[], id: string) => list.find((p) => idOf(p) === id) ?? null;
  const nameOf = (list: Loose[], id: string) => { const p = who(list, id); return p ? displayNameOf(p) : ''; };

  const view = (r: Report, list: Loose[], at: Date): ReportView => {
    const owner = who(list, r.userId);
    const zone = branchZone(r.branch);
    const week = { start: r.weekStart, end: r.weekEnd };
    const due = dueInstant(week, zone);
    return {
      id: r.id, userId: r.userId, userName: owner ? displayNameOf(owner) : '', branch: r.branch, weekStart: r.weekStart, weekEnd: r.weekEnd, status: r.status,
      sections: r.sections, dismissed: r.dismissed,
      draft: { state: r.draftState, source: r.draftSource, note: r.draftNote },
      sentAt: r.sentAt?.toISOString() ?? null, sentLate: r.sentLate, readAt: r.readAt?.toISOString() ?? null, reopenedCount: r.reopenedCount, updatedAt: r.updatedAt.toISOString(),
      dueAt: due.toISOString(),
      recipients: { to: r.recipients.to ? { name: r.recipients.to.name, email: r.recipients.to.email } : null, cc: r.recipients.cc ? { name: r.recipients.cc.name, email: r.recipients.cc.email } : null },
      standing: standingOf({ report: r, onLeave: Boolean(r.facts?.onLeave), now: at, due })
    };
  };

  /** A draft whose job never answered (a crashed Lambda): written from the log by code, so the rep is never left waiting. */
  async function settleStale(r: Report, at: Date): Promise<Report> {
    if (!stale(r, at)) return r;
    const sections = r.facts ? mergeRefresh(r.sections, factsDraft(r.facts), r.dismissed) : r.sections;
    await data.finishDraft({ id: r.id, token: r.draftToken, sections, state: 'failed', source: 'facts', note: 'The writer took too long, so this is your week’s log under each heading.', now: at });
    await data.addLog({ reportId: r.id, kind: 'draft_failed', note: 'stale' });
    return (await data.reportById(r.id)) ?? r;
  }

  const own = async (viewer: Viewer, id: string): Promise<Report> => {
    const r = await data.reportById(id);
    if (!r || r.userId !== viewer.id || !canWriteWeeklyReport(viewer)) throw notFound();
    return r;
  };

  /** Opens a week: your own (made empty the first time), or — with `userId` — someone else's SENT report you may read. */
  async function open(viewer: Viewer, { week: weekParam, userId }: { week?: string; userId?: string }) {
    const at = now();
    const list = await staff();
    const me = who(list, viewer.id) ?? viewer.doc;
    const asked = userId && userId !== viewer.id ? userId : '';
    const owner = asked ? who(list, asked) : me;
    if (!owner) throw notFound();
    const person = personOf(owner);
    if (weekParam !== undefined && !isWeekStart(weekParam)) throw new ReportError(400, 'week', 'Pick a week that starts on a Sunday.');
    const week: Week = weekParam ? weekOf(weekParam)! : currentWeek(at, person.zone);

    if (asked) {
      // Reading someone else's report: only when it is sent, and only if the switches reach them.
      if (!mayReadReport(viewer.doc, asked, list)) throw notFound();
      const r = await data.reportFor(asked, week.start);
      if (!r || r.status !== 'sent') throw notFound();
      let report = r;
      if (r.recipients.to?.id === viewer.id && !r.readAt && (await data.markRead(r.id, at))) {
        await data.addLog({ reportId: r.id, kind: 'read', byId: viewer.id, byName: viewer.name, at });
        report = (await data.reportById(r.id)) ?? r;
      }
      return { week, now: at.toISOString(), mine: false, report: view(report, list, at), facts: report.facts, changedSinceDraft: false, reportsTo: null, problems: [] as string[], lastWeek: null };
    }

    if (!canWriteWeeklyReport(viewer)) throw notFound();
    if (isFutureWeek(week, at, person.zone)) throw new ReportError(400, 'future', 'That week hasn’t started yet.');
    const ensured = await data.ensureReport({ userId: person.id, week, branch: person.branch, by: viewer.id, byName: viewer.name, now: at });
    let report = await settleStale(ensured.report, at);

    let facts: Facts | null = report.facts;
    let changed = false;
    if (report.status === 'draft') {
      facts = await factsFor(person, week, at, list);
      // Opened for the first time with something to write about: the draft starts by itself (a week with nothing in it waits for a tap).
      const busy = facts.numbers.visitsTotal + facts.resources.length + facts.lostSales.length + facts.next.calendar.length > 0;
      const thisOrLast = week.start >= previousWeekOf(currentWeek(at, person.zone)).start;
      if (ensured.created && busy && thisOrLast) {
        const t = token();
        const started = await data.startDraft({ id: report.id, token: t, facts, now: at });
        if (started) {
          await data.addLog({ reportId: report.id, kind: 'draft', byId: viewer.id, byName: viewer.name, at });
          await start({ reportId: report.id, token: t });
          report = started;
        }
      } else if (report.facts) changed = factsSignature(report.facts) !== factsSignature(facts);
    }

    const reportsToId = String(owner.reportsToId ?? '');
    const boss = reportsToId ? who(list, reportsToId) : null;
    const problems: string[] = [];
    if (!boss) problems.push('no_reports_to');
    else if (!String(boss.email || '').trim()) problems.push('no_manager_email');

    // The catch-up banner: last week's report isn't sent and the week had real work in it.
    const last = previousWeekOf(week);
    const lastRow = await data.reportFor(person.id, last.start);
    let lastWeek: { week: Week; state: 'unsent' } | null = null;
    if (!(lastRow?.status === 'sent') && !(lastRow?.facts?.onLeave) && await activity(person.id, last) > 0) lastWeek = { week: last, state: 'unsent' };

    return {
      week, now: at.toISOString(), mine: true, report: view(report, list, at), facts, changedSinceDraft: changed,
      reportsTo: boss ? { id: idOf(boss), name: displayNameOf(boss), email: String(boss.email || '') } : null, problems, lastWeek
    };
  }

  async function save(viewer: Viewer, id: string, { expectedUpdatedAt, sections }: { expectedUpdatedAt: unknown; sections: unknown }) {
    const r = await own(viewer, id);
    const expected = new Date(String(expectedUpdatedAt ?? ''));
    if (!expectedUpdatedAt || Number.isNaN(expected.getTime())) throw new ReportError(400, 'expected', 'Reload this report and try again.');
    if (r.status === 'sent') throw new ReportError(409, 'sent', 'This report was already sent. Reopen it to change it.');
    const cleaned = applyEdit(r.sections, sections, r.dismissed, r.facts ? knownRefsOf(r.facts) : new Set());
    const result = await data.saveSections({ id, expectedUpdatedAt: expected, sections: cleaned.sections, dismissed: cleaned.dismissed, now: now() });
    if (result.result === 'ok') return { updatedAt: result.report.updatedAt.toISOString(), sections: result.report.sections, dismissed: result.report.dismissed };
    if (result.result === 'missing') throw notFound();
    const message = { stale: 'This report changed somewhere else. Reload to see the latest.', sent: 'This report was already sent. Reopen it to change it.',
      drafting: 'The draft is still being written. Your changes will be possible in a moment.', sending: 'This report is being sent.' }[result.result];
    const current = result.result === 'stale' ? await data.reportById(id) : null;
    throw new ReportError(409, result.result, message, current ? { updatedAt: current.updatedAt.toISOString() } : {});
  }

  /** "Draft with AI" and "Refresh from my log": the log is read again and the writer asked; what the rep wrote or kept stays. */
  async function draft(viewer: Viewer, id: string, kind: 'draft' | 'refreshed' = 'draft') {
    const at = now();
    const r = await own(viewer, id);
    if (r.status === 'sent') throw new ReportError(409, 'sent', 'This report was already sent. Reopen it to change it.');
    const list = await staff();
    if (r.draftState === 'running' && !stale(r, at)) return { started: false, report: view(r, list, at) }; // already being written
    const settled = await settleStale(r, at);
    const owner = who(list, r.userId);
    if (!owner) throw notFound();
    const facts = await factsFor(personOf(owner), { start: r.weekStart, end: r.weekEnd }, at, list);
    const t = token();
    const started = await data.startDraft({ id, token: t, facts, now: at });
    if (!started) throw new ReportError(409, 'sending', 'This report is being sent.');
    await data.addLog({ reportId: id, kind, byId: viewer.id, byName: viewer.name, at });
    await start({ reportId: id, token: t });
    void settled;
    return { started: true, report: view(started, list, at) };
  }

  async function send(viewer: Viewer, id: string) {
    const at = now();
    const r = await own(viewer, id);
    if (r.status === 'sent') return { alreadySent: true, report: view(r, await staff(), at) };
    if (r.draftState === 'running' && !stale(r, at)) throw new ReportError(409, 'drafting', 'The draft is still being written. Send it when it’s ready.');
    const list = await staff();
    const owner = who(list, r.userId);
    if (!owner) throw notFound();
    const bossId = String(owner.reportsToId ?? '');
    const boss = bossId ? who(list, bossId) : null;
    if (!boss) throw new ReportError(400, 'no_reports_to', 'No one is set to read your report yet. Ask an admin to set “Reports to” on your account.');
    const bossEmail = String(boss.email || '').trim();
    if (!bossEmail) throw new ReportError(400, 'no_manager_email', `${displayNameOf(boss)} has no email on file, so the report has nowhere to go. Ask an admin to add one.`);
    const repEmail = String(owner.email || '').trim();

    if (!(await data.claimSend(id, at))) {
      const now2 = await data.reportById(id);
      if (now2?.status === 'sent') return { alreadySent: true, report: view(now2, list, at) };
      throw new ReportError(409, 'sending', 'This report is already being sent.');
    }
    try {
      const person = personOf(owner);
      const week = { start: r.weekStart, end: r.weekEnd };
      // Numbers are counted again now, so what is sent and frozen is what the log says at this moment.
      const fresh = await factsFor(person, week, at, list);
      if (!hasContent(r.sections) && !fresh.onLeave) throw new ReportError(400, 'empty', 'Add at least one point before sending.');
      const late = isLate(at, week, person.zone);
      const updated = r.reopenedCount > 0;
      const reason = updated ? ((await data.logOf(id)).filter((l) => l.kind === 'reopened').pop()?.note ?? '') : '';
      const doc = reportDoc({ facts: fresh, sections: r.sections, late, updated, reopenReason: reason });
      let attachment: { filename: string; content: Uint8Array }[] = [];
      try {
        attachment = [{ filename: `Weekly Report - ${doc.person} - ${r.weekStart}.pdf`.replace(/[^\w .,\-()]/g, ''), content: await pdf(doc) }];
      } catch (error) { console.error('[weekly-report] the PDF could not be made; sending the email alone:', (error as Error).message); }
      const result = await mail({
        to: bossEmail, ...(repEmail ? { cc: repEmail, replyTo: repEmail } : {}),
        subject: reportSubject({ person: doc.person, week, updated }),
        html: reportEmailHtml(doc, { replyTo: repEmail }), attachments: attachment, kind: 'weekly_report'
      });
      if (!result.success) throw new ReportError(502, 'email', 'The email didn’t go out. Nothing was sent; try again in a minute.');
      const recipients: Recipients = {
        to: { id: idOf(boss), name: displayNameOf(boss), email: bossEmail },
        ...(repEmail ? { cc: { id: r.userId, name: displayNameOf(owner), email: repEmail } } : {})
      };
      const done = await data.finishSend({ id, sentAt: at, late, recipients, facts: fresh, sections: r.sections });
      await data.addLog({ reportId: id, kind: updated ? 'updated_copy' : 'sent', byId: viewer.id, byName: viewer.name, note: late ? 'late' : '', at });
      return { alreadySent: false, report: view(done ?? (await data.reportById(id))!, list, at) };
    } catch (error) {
      await data.releaseSend(id);
      throw error;
    }
  }

  async function reopen(viewer: Viewer, id: string, reasonRaw: unknown) {
    const at = now();
    const r = await own(viewer, id);
    const reason = cleanReason(reasonRaw);
    const problem = reasonProblem(reason);
    if (problem) throw new ReportError(400, 'reason', problem);
    if (r.status !== 'sent') throw new ReportError(409, 'not_sent', 'This report hasn’t been sent.');
    const opened = await data.reopen(id, at);
    if (!opened) throw new ReportError(409, 'not_sent', 'This report hasn’t been sent.');
    await data.addLog({ reportId: id, kind: 'reopened', byId: viewer.id, byName: viewer.name, note: reason, at });
    return { report: view(opened, await staff(), at) };
  }

  /** The manager's table for one week: everyone the viewer's switches reach who writes a report, and where theirs stands. */
  async function team(viewer: Viewer, weekParam?: string) {
    if (!canSeeTeamReports(viewer) && !canSeeAllReports(viewer)) throw notFound();
    const at = now();
    if (weekParam !== undefined && !isWeekStart(weekParam)) throw new ReportError(400, 'week', 'Pick a week that starts on a Sunday.');
    const list = await staff();
    const reach = readableBy(viewer.doc, list);
    const people = list.filter((p) => idOf(p) !== viewer.id && inTeam(reach, idOf(p)) && p.isActive !== false && (p.permissions as string[] | undefined)?.includes(WEEKLY_REPORT.WRITE));
    const week: Week = weekParam ? weekOf(weekParam)! : currentWeek(at, personOf(who(list, viewer.id) ?? viewer.doc).zone);
    const ids = people.map(idOf);
    const [reports, off] = await Promise.all([data.reportsForWeek(week.start, ids), timeOff(ids, week)]);
    const byUser = new Map(reports.map((r) => [r.userId, r]));
    const rows = people.map((p) => {
      const r = byUser.get(idOf(p)) ?? null;
      const person = personOf(p);
      const due = dueInstant(week, person.zone);
      const standing = standingOf({ report: r, onLeave: isOnLeave(off.get(idOf(p)) ?? [], week), now: at, due });
      return {
        userId: idOf(p), name: displayNameOf(p), branch: person.branch, reportsTo: nameOf(list, String(p.reportsToId ?? '')), reportId: r?.id ?? null,
        standing, label: STANDING_LABEL[standing], sentAt: r?.sentAt?.toISOString() ?? null, readAt: r?.readAt?.toISOString() ?? null, read: Boolean(r?.readAt),
        // A report you may read is a SENT one; "to you" says it was addressed to the viewer (it is what Read tracks).
        toMe: r?.recipients.to?.id === viewer.id, dueAt: due.toISOString()
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { week, previous: previousWeekOf(week), next: nextWeekOf(week), now: at.toISOString(), rows, counts: teamCounts(rows) };
  }

  return { open, save, draft, send, reopen, team };
}

export type WeeklyReports = ReturnType<typeof createWeeklyReports>;
