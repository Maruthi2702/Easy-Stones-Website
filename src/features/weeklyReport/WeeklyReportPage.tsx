import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Send, SlidersHorizontal, Undo2 } from 'lucide-react';
import FormModal from '../../components/shared/form/FormModal';
import { DatePicker } from '../../components/shared/calendar/Calendar';
import { canSeeAllReports, canSeeTeamReports, canWriteWeeklyReport, weekOf } from '../../utils/weeklyReport';
import { loadTeam } from './weeklyReportApi';
import type { TeamAnswer, TeamRow } from './weeklyReportApi';
import { useWeeklyReport } from './useWeeklyReport';
import { dueLine, saveLabel, sendCheck, sentLine, stepWeek, weekHeading } from './weeklyReportView';
import FactsStrip from './FactsStrip';
import SectionCards from './SectionCard';
import TeamView from './TeamView';
import { ConflictDialog, ReopenDialog, SendDialog } from './Dialogs';
import './WeeklyReport.css';

type User = { permissions?: string[] } | null;
type Mode = 'mine' | 'team';

/**
 * Sales → Weekly Report (2026-12-22): your week, written from your own log and edited by you, then emailed to your manager —
 * or, for someone who reads reports, the team's week. Rules: docs/WEEKLY_REPORT_RULES.md. Needs one of the three Weekly Report
 * switches; without any, the server answers 404 and this page isn't offered.
 */
export default function WeeklyReportPage({ currentUser = null, sidebarToggle = null }: { currentUser?: User; sidebarToggle?: ReactNode }) {
  const writes = canWriteWeeklyReport(currentUser);
  const reads = canSeeTeamReports(currentUser) || canSeeAllReports(currentUser);
  const [mode, setMode] = useState<Mode>(writes ? 'mine' : 'team');
  const [week, setWeek] = useState<string | undefined>(undefined);
  const [opened, setOpened] = useState<string>(''); // a teammate's sent report, by user id
  const [dialog, setDialog] = useState<'' | 'send' | 'reopen'>('');
  const [weekSheet, setWeekSheet] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 15_000); return () => clearInterval(t); }, []);

  const r = useWeeklyReport({ week: mode === 'mine' || opened ? week : undefined, userId: opened });
  const [team, setTeam] = useState<TeamAnswer | null>(null);
  const [teamError, setTeamError] = useState('');
  const [teamLoading, setTeamLoading] = useState(false);
  useEffect(() => {
    if (mode !== 'team' || opened) return;
    const ctl = new AbortController(); setTeamLoading(true); setTeamError('');
    loadTeam(week, ctl.signal).then((t) => { setTeam(t); setTeamLoading(false); }, (e: unknown) => { if ((e as Error)?.name !== 'AbortError') { setTeamError(e instanceof Error ? e.message : 'Couldn’t load the team.'); setTeamLoading(false); } });
    return () => ctl.abort();
  }, [mode, week, opened]);

  const shownWeek = (mode === 'team' && !opened ? team?.week : r.answer?.week) ?? null;
  const showingReport = mode === 'mine' || Boolean(opened);
  const step = (by: number) => { const start = shownWeek?.start; if (start) setWeek(stepWeek(start, by)); };
  const answer = r.answer; const report = r.report;
  const isFuture = Boolean(r.error && /hasn’t started/.test(r.error));
  const check = answer ? sendCheck(answer, r.busy === 'send', r.drafting) : { canSend: false, reason: '' };
  const lastWeek = answer?.lastWeek ?? null;
  const late = Boolean(report && answer && Date.parse(answer.now) > Date.parse(report.dueAt));

  return (
    <div className="wr" data-user={currentUser ? 'staff' : ''}>
      <div className="wr-page">
        <div className="wr-head">
          {sidebarToggle}
          <div className="wr-ttl">
            <h1>Weekly Report</h1>
            <span>{shownWeek ? weekHeading(shownWeek) : 'Loading…'}{report && mode === 'mine' && report.status === 'draft' && answer ? ` · Draft · ${dueLine(report.dueAt, answer.now, report.status)}` : ''}</span>
          </div>
          <div className="wr-tools">
            {writes && reads && (
              <div className="wr-switch" role="tablist" aria-label="View">
                <button type="button" role="tab" aria-selected={mode === 'mine'} className={mode === 'mine' ? 'is-on' : ''} onClick={() => { setMode('mine'); setOpened(''); }}>My report</button>
                <button type="button" role="tab" aria-selected={mode === 'team'} className={mode === 'team' ? 'is-on' : ''} onClick={() => { setMode('team'); setOpened(''); }}>Team</button>
              </div>
            )}
            <div className="wr-weeknav">
              <button type="button" className="wr-round" onClick={() => step(-1)} aria-label="Previous week"><ChevronLeft size={16} aria-hidden="true" /></button>
              <DatePicker value={shownWeek?.start ?? ''} highlightWeek ariaLabel="Pick a week" sheetTitle="Week" formatText={() => (shownWeek ? weekHeading(shownWeek) : '')} onChange={(d) => { const w = d ? weekOf(d) : null; if (w) setWeek(w.start); }} />
              <button type="button" className="wr-round" onClick={() => step(1)} aria-label="Next week" disabled={isFuture}><ChevronRight size={16} aria-hidden="true" /></button>
            </div>
            <button type="button" className={`wr-filter${week ? ' is-on' : ''}`} onClick={() => setWeekSheet(true)} aria-label="Choose the week" title="Choose the week"><SlidersHorizontal size={18} aria-hidden="true" /></button>
          </div>
        </div>

        {opened && <button type="button" className="wr-back" onClick={() => setOpened('')}><ChevronLeft size={14} aria-hidden="true" /> Back to the team</button>}

        {mode === 'team' && !opened && <TeamView team={team} loading={teamLoading} error={teamError} onOpen={(row: TeamRow) => setOpened(row.userId)} />}

        {showingReport && r.loading && !answer && <p className="wr-muted" role="status">Opening your week…</p>}
        {showingReport && r.error && <div className="wr-note is-error" role="alert">{r.error} <button type="button" className="wr-link" onClick={r.retry}>Try again</button></div>}

        {showingReport && answer && report && r.sections && (
          <>
            {lastWeek && mode === 'mine' && !opened && report.weekStart === answer.week.start && (
              <div className="wr-note">Last week’s report ({weekHeading(lastWeek.week)}) was never sent. <button type="button" className="wr-link" onClick={() => setWeek(lastWeek.week.start)}>Open it</button></div>
            )}
            {mode === 'mine' && report.status === 'draft' && !check.canSend && check.reason && !r.drafting && <div className="wr-note is-warn">{check.reason}</div>}
            {report.status === 'sent' && (
              <div className="wr-note is-ok">
                <span>{sentLine(report)}{report.sentLate ? ' · Sent late' : ''}{report.reopenedCount ? ` · Updated ${report.reopenedCount}×` : ''}</span>
                {answer.mine && writes && <button type="button" className="wr-btn" onClick={() => setDialog('reopen')}><Undo2 size={14} aria-hidden="true" /> Reopen</button>}
              </div>
            )}
            {r.drafting && <div className="wr-note is-busy" role="status"><RefreshCw size={14} className="wr-spin" aria-hidden="true" /> Writing your draft from your log… {r.slow ? 'This is taking longer than usual. ' : ''}{r.slow && <button type="button" className="wr-link" onClick={r.retry}>Check again</button>}</div>}
            {report.draft.state === 'failed' && !r.drafting && report.status === 'draft' && <div className="wr-note is-warn">{report.draft.note || 'The AI draft didn’t come through, so your log is listed under each heading.'} <button type="button" className="wr-link" onClick={() => void r.startDraft('refresh')}>Try again</button></div>}
            {answer.changedSinceDraft && report.status === 'draft' && !r.drafting && answer.mine && <div className="wr-note">Your log has changed since this was written. <button type="button" className="wr-link" onClick={() => void r.startDraft('refresh')}>Refresh from my log</button> (your edits are kept)</div>}
            {answer.mine && report.status === 'draft' && report.draft.state === 'none' && !r.drafting && <div className="wr-note">Nothing drafted yet. <button type="button" className="wr-link" onClick={() => void r.startDraft('draft')}>Write a draft from my log</button></div>}
            {r.actionError && <div className="wr-note is-error" role="alert">{r.actionError} <button type="button" className="wr-link" onClick={r.clearActionError}>Dismiss</button></div>}

            {answer.facts && <FactsStrip facts={answer.facts} />}
            <SectionCards sections={r.sections} facts={answer.facts} readOnly={!r.editable} edits={r} />

            {answer.mine && report.status === 'draft' && (
              <div className="wr-bar">
                <span className="wr-savebox">
                  <span className={`wr-save is-${r.saveState}`} role="status">{saveLabel(r.saveState, r.savedAt, clock)}</span>
                  {answer.reportsTo && <span className="wr-goesto">Goes to {answer.reportsTo.name} when you send</span>}
                </span>
                <button type="button" className="wr-btn" disabled={r.drafting || r.busy === 'draft'} onClick={() => void r.startDraft('refresh')}><RefreshCw size={14} aria-hidden="true" /> Refresh from my log</button>
                <button type="button" className="wr-btn is-primary" disabled={!check.canSend || r.busy === 'send'} title={check.reason} onClick={() => setDialog('send')}><Send size={14} aria-hidden="true" /> Send</button>
              </div>
            )}
            {r.removed && (
              <div className="wr-toast" role="status">Point deleted. <button type="button" className="wr-link" onClick={r.undoRemove}>Undo</button></div>
            )}
          </>
        )}

        {weekSheet && (
          <FormModal title="Week" size="s" hideFooter onClose={() => setWeekSheet(false)}>
            <div className="wr-pop"><div className="wr-weeksheet">
              <button type="button" className="wr-round" onClick={() => step(-1)} aria-label="Previous week"><ChevronLeft size={18} aria-hidden="true" /></button>
              <b>{shownWeek ? weekHeading(shownWeek) : ''}</b>
              <button type="button" className="wr-round" onClick={() => step(1)} aria-label="Next week" disabled={isFuture}><ChevronRight size={18} aria-hidden="true" /></button>
            </div>
            <div className="wr-choose">
              <button type="button" className="wr-btn" onClick={() => { setWeek(undefined); setWeekSheet(false); }}>This week</button>
              <button type="button" className="wr-btn is-primary" onClick={() => setWeekSheet(false)}>Done</button>
            </div></div>
          </FormModal>
        )}
        {r.conflict && <ConflictDialog onChoose={(keep) => void r.resolveConflict(keep)} />}
        {dialog === 'send' && answer && r.sections && (
          <SendDialog answer={answer} sections={r.sections} late={late} saving={r.busy === 'send'} error={r.actionError} onClose={() => { setDialog(''); r.clearActionError(); }}
            onSend={() => { void r.send().then((ok) => { if (ok) setDialog(''); }); }} />
        )}
        {dialog === 'reopen' && (
          <ReopenDialog saving={r.busy === 'reopen'} error={r.actionError} onClose={() => { setDialog(''); r.clearActionError(); }}
            onReopen={(reason) => { void r.reopen(reason).then((ok) => { if (ok) setDialog(''); }); }} />
        )}
      </div>
    </div>
  );
}
