import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, draftReport, openWeek, reopenReport, saveReport, sendReport } from './weeklyReportApi';
import type { OpenAnswer, ReportView } from './weeklyReportApi';
import type { Point, SectionId, Sections } from '../../utils/weeklyReport';
import {
  OFFLINE_RETRY_MS, POLL_GIVE_UP_MS, POLL_MS, SAVE_DEBOUNCE_MS, addPoint, clearLocalCopy, editPoint, keepIdea, readLocalCopy, removePoint, restorePoint, sectionsEqual, writeLocalCopy
} from './weeklyReportView';
import type { SaveState, Store } from './weeklyReportView';

/**
 * One week of one report, as the screen needs it: the answer from the server, the sections as they are on screen, and the three jobs
 * that keep them honest — autosave (a short pause after typing, with the copy kept on this device in between), polling while the
 * draft is being written, and the conflict prompt when someone changed it somewhere else. The rules for each are in
 * docs/WEEKLY_REPORT_RULES.md; the pure parts are weeklyReportView.ts.
 */
const deviceStore = (): Store | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };

export type Conflict = { mine: Sections; theirs: Sections };
export type Removed = { sectionId: SectionId; point: Point; index: number };

export function useWeeklyReport({ week, userId = '', store = deviceStore() }: { week?: string; userId?: string; store?: Store | null }) {
  const [answer, setAnswer] = useState<OpenAnswer | null>(null);
  const [sections, setSectionsState] = useState<Sections | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState<'' | 'draft' | 'send' | 'reopen'>('');
  const [actionError, setActionError] = useState('');
  const [slow, setSlow] = useState(false);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [reload, setReload] = useState(0);

  const sectionsRef = useRef<Sections | null>(null);
  const answerRef = useRef<OpenAnswer | null>(null);
  const baseRef = useRef('');
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const polledFor = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (timer.current) clearTimeout(timer.current); }; }, []);

  const report = answer?.report ?? null;
  const reportId = report?.id ?? '';
  const mine = answer?.mine ?? false;
  const drafting = report?.draft.state === 'running';
  const editable = Boolean(answer && mine && report?.status === 'draft' && !drafting);

  const adopt = useCallback((next: OpenAnswer, keepSections = false) => {
    answerRef.current = next; setAnswer(next);
    baseRef.current = next.report.updatedAt;
    if (!keepSections) { sectionsRef.current = next.report.sections; setSectionsState(next.report.sections); }
  }, []);
  const adoptReport = useCallback((r: ReportView, keepSections = false) => {
    const prev = answerRef.current;
    if (prev) adopt({ ...prev, report: r }, keepSections);
  }, [adopt]);

  // ── Load ───────────────────────────────────────────────────────────────
  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true); setError(''); setConflict(null); setRemoved(null); setSaveState('idle'); setSlow(false); polledFor.current = 0; dirtyRef.current = false;
    openWeek(week, userId || undefined, ctl.signal).then((a) => {
      if (!alive.current) return;
      adopt(a);
      setLoading(false);
      if (a.mine && a.report.status === 'draft') {
        const local = readLocalCopy(store, a.report.id);
        if (local && !sectionsEqual(local.sections, a.report.sections)) {
          if (local.baseUpdatedAt === a.report.updatedAt) { sectionsRef.current = local.sections; setSectionsState(local.sections); dirtyRef.current = true; setSaveState('dirty'); schedule(0); }
          else setConflict({ mine: local.sections, theirs: a.report.sections });
        } else if (local) clearLocalCopy(store, a.report.id);
      }
    }, (e: unknown) => {
      if ((e as Error)?.name === 'AbortError' || !alive.current) return;
      setError(e instanceof Error ? e.message : 'Couldn’t load the report.');
      setLoading(false);
    });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, userId, reload]);

  // ── Save ───────────────────────────────────────────────────────────────
  const persist = useCallback(async (): Promise<boolean> => {
    const id = answerRef.current?.report.id; const current = sectionsRef.current;
    if (!id || !current || savingRef.current) return false;
    savingRef.current = true; setSaveState('saving');
    const sent = current;
    try {
      const out = await saveReport(id, baseRef.current, sent);
      if (!alive.current) return true;
      baseRef.current = out.updatedAt;
      if (answerRef.current) answerRef.current = { ...answerRef.current, report: { ...answerRef.current.report, updatedAt: out.updatedAt } };
      if (sectionsRef.current === sent) { dirtyRef.current = false; clearLocalCopy(store, id); setSaveState('saved'); setSavedAt(Date.now()); }
      else schedule(0);
      return true;
    } catch (e) {
      if (!alive.current) return false;
      const err = e as ApiError;
      if (err.code === 'network' || err.status === 0) { setSaveState('offline'); schedule(OFFLINE_RETRY_MS); }
      else if (err.status === 409 && err.code === 'stale') {
        // Someone (another tab, a phone) saved first: fetch theirs and ask which to keep.
        try { const latest = await openWeek(answerRef.current?.week.start, undefined); if (alive.current) { setConflict({ mine: current, theirs: latest.report.sections }); adopt(latest, true); setSaveState('conflict'); } } catch { setSaveState('error'); schedule(OFFLINE_RETRY_MS); }
      } else if (err.status === 409 && (err.code === 'drafting' || err.code === 'sending')) { setSaveState('dirty'); schedule(2500); }
      else if (err.status === 409 && err.code === 'sent') { setReload((n) => n + 1); }
      else { setSaveState('error'); schedule(OFFLINE_RETRY_MS); }
      return false;
    } finally { savingRef.current = false; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adopt, store]);

  function schedule(ms: number) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; if (dirtyRef.current && !savingRef.current) void persist(); else if (dirtyRef.current) schedule(300); }, ms);
  }

  /** Saves now (before Send, Refresh, Reopen or leaving the week) and says whether nothing is left unsaved. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    for (let i = 0; i < 20 && savingRef.current; i++) await new Promise((r) => setTimeout(r, 50));
    if (!dirtyRef.current) return true;
    const ok = await persist();
    return ok && !dirtyRef.current;
  }, [persist]);

  const change = useCallback((fn: (s: Sections) => Sections) => {
    const current = sectionsRef.current; if (!current || !answerRef.current) return;
    const next = fn(current); if (next === current) return;
    sectionsRef.current = next; setSectionsState(next); dirtyRef.current = true; setSaveState('dirty');
    writeLocalCopy(store, answerRef.current.report.id, { sections: next, baseUpdatedAt: baseRef.current, savedAt: new Date().toISOString() });
    schedule(SAVE_DEBOUNCE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  // Back online, or the tab comes back: try again at once.
  useEffect(() => {
    const retry = () => { if (dirtyRef.current && !savingRef.current && !conflict) void persist(); };
    window.addEventListener('online', retry);
    const vis = () => { if (document.visibilityState === 'visible') retry(); };
    document.addEventListener('visibilitychange', vis);
    return () => { window.removeEventListener('online', retry); document.removeEventListener('visibilitychange', vis); };
  }, [persist, conflict]);

  // Closing the tab with something unsaved asks first; the device copy is there either way.
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  // ── The draft is being written: ask every couple of seconds until it is done ──
  useEffect(() => {
    if (!drafting || !mine) return;
    const started = Date.now() - polledFor.current;
    const id = setInterval(async () => {
      polledFor.current = Date.now() - started;
      if (polledFor.current > POLL_GIVE_UP_MS) { clearInterval(id); setSlow(true); return; }
      try {
        const next = await openWeek(answerRef.current?.week.start);
        if (!alive.current) return;
        if (next.report.draft.state !== 'running') { clearInterval(id); polledFor.current = 0; setBusy((b) => (b === 'draft' ? '' : b)); adopt(next); }
      } catch { /* the next tick tries again */ }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [drafting, mine, adopt, reportId]);

  // The "Point deleted — Undo" notice goes by itself.
  useEffect(() => {
    if (!removed) return;
    const t = setTimeout(() => setRemoved(null), 8000);
    return () => clearTimeout(t);
  }, [removed]);

  // ── Actions ────────────────────────────────────────────────────────────
  const act = useCallback(async <T,>(kind: 'draft' | 'send' | 'reopen', run: () => Promise<T>): Promise<T | null> => {
    setBusy(kind); setActionError('');
    try { return await run(); }
    catch (e) { setActionError(e instanceof Error ? e.message : 'That didn’t work. Try again.'); setBusy(''); return null; }
  }, []);

  const startDraft = useCallback(async (kind: 'draft' | 'refresh') => {
    if (!answerRef.current) return;
    if (!(await flush())) { setActionError('Your last change isn’t saved yet. Try again in a moment.'); return; }
    setSlow(false); polledFor.current = 0;
    const out = await act('draft', () => draftReport(answerRef.current!.report.id, kind));
    if (out) { adoptReport(out.report); if (!out.started && out.report.draft.state !== 'running') setBusy(''); }
  }, [act, adoptReport, flush]);

  const send = useCallback(async () => {
    if (!answerRef.current) return false;
    if (!(await flush())) { setActionError('Your last change isn’t saved yet. Try again in a moment.'); return false; }
    const out = await act('send', () => sendReport(answerRef.current!.report.id));
    if (!out) return false;
    clearLocalCopy(store, out.report.id); dirtyRef.current = false;
    setReload((n) => n + 1); setBusy('');
    return true;
  }, [act, flush, store]);

  const reopen = useCallback(async (reason: string) => {
    if (!answerRef.current) return false;
    const out = await act('reopen', () => reopenReport(answerRef.current!.report.id, reason));
    if (!out) return false;
    setReload((n) => n + 1); setBusy('');
    return true;
  }, [act]);

  const resolveConflict = useCallback(async (keep: 'mine' | 'theirs') => {
    const c = conflict; if (!c) return;
    setConflict(null);
    if (keep === 'theirs') { sectionsRef.current = c.theirs; setSectionsState(c.theirs); dirtyRef.current = false; clearLocalCopy(store, answerRef.current?.report.id ?? ''); setSaveState('saved'); setSavedAt(Date.now()); return; }
    sectionsRef.current = c.mine; setSectionsState(c.mine); dirtyRef.current = true; setSaveState('dirty'); schedule(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflict, store]);

  const edits = useMemo(() => ({
    edit: (sectionId: SectionId, pointId: string, text: string) => change((s) => editPoint(s, sectionId, pointId, text)),
    add: (sectionId: SectionId, text = '', extra: Partial<Point> = {}) => change((s) => addPoint(s, sectionId, text, undefined, extra)),
    remove: (sectionId: SectionId, pointId: string) => {
      const cur = sectionsRef.current; if (!cur) return;
      const out = removePoint(cur, sectionId, pointId);
      if (!out.removed) return;
      setRemoved({ sectionId, ...out.removed });
      change(() => out.sections);
    },
    undoRemove: () => { if (!removed) return; const r = removed; setRemoved(null); change((s) => restorePoint(s, r.sectionId, r.point, r.index)); },
    keep: (pointId: string, kept: boolean) => change((s) => keepIdea(s, pointId, kept))
  }), [change, removed]);

  return {
    answer, report, sections, loading, error, mine, editable, drafting, slow, saveState, savedAt, conflict, busy, actionError, removed,
    ...edits, flush, startDraft, send, reopen, resolveConflict, retry: () => setReload((n) => n + 1), clearActionError: () => setActionError('')
  };
}
