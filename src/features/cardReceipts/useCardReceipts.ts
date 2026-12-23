import { useCallback, useEffect, useRef, useState } from 'react';
import { newVisitId } from '../../utils/visitForm';
import { CARD_RECEIPTS, can, inRange, monthOf } from '../../utils/cardReceipts';
import { parseSavedPeriod, savedPeriodKey } from './savedFilters';
import { isTodo } from './cardReceiptsView';
import { mayUseStatements } from '../../utils/receiptTabs';
import { isStatementMonth } from '../../utils/statementMonth';
import { scopeKey, NOT_ON_STATEMENT, type StatementScope } from '../../utils/statementScope';
import * as api from './cardReceiptsApi';
import type { DetailsBody, ExpenseBody } from './cardReceiptsApi';
import { reasonOf } from './cardReceiptsView';
import type { AddableHolder, Expense, Me, ReceiptsUser, RemindBody } from './types';

/** The least time between two reads of Waiting for me / To do when the page comes back into view. */
export const REFRESH_GAP_MS = 30_000;
/** The statement picked in Period → Statement month, kept for this tab's session, per person. */
const statementKey = (viewerId: string) => (viewerId ? `ccr-statement:${viewerId}` : '');

/**
 * Credit Card Receipts' data: who's signed in (their card, the categories,
 * their role), the month on screen and its expenses — every cardholder's with
 * View all, else their own — and what waits for them (any month): receipts
 * they approve, and questions asked of them. Answers for a month no longer on
 * screen are ignored.
 *
 * Every decision sends the `updatedAt` the screen saw; a 409 `changed` reloads
 * the lists so the receipt shows as it is now, and the error is thrown on for
 * the screen to show.
 */
export function useCardReceipts(user: ReceiptsUser | null) {
  const canAll = can(user, CARD_RECEIPTS.VIEW_ALL);
  // View branch sees the caller's team (the server decides who); both read the list as scope 'all'.
  const viewAll = canAll || can(user, CARD_RECEIPTS.VIEW_BRANCH);
  const teamOnly = viewAll && !canAll;
  const approver = can(user, CARD_RECEIPTS.APPROVE);
  const [me, setMe] = useState<Me | null>(null);
  const [month, setMonthOnly] = useState('');
  // A custom From–To on the Expenses tab; null = the month.
  const [range, setRangeOnly] = useState<{ from: string; to: string } | null>(null);
  // "Statement month" (2026-12-11, Accounting / Admin): one bank's statement instead of a calendar period; null = the period.
  const canStatements = mayUseStatements(user);
  const [statement, setStatementOnly] = useState<StatementScope | null>(null);
  /** Picking a month leaves any custom range and any statement. */
  const setMonth = useCallback((m: string) => { setRangeOnly(null); setStatementOnly(null); setMonthOnly(m); }, []);
  /** Applying a custom range leaves any statement; null (clearing it) leaves the statement as it is. */
  const setRange = useCallback((r: { from: string; to: string } | null) => { if (r) setStatementOnly(null); setRangeOnly(r); }, []);
  /** Pick a bank's statement (a real month also moves the Statements tab to it), or null to go back to the period. */
  const setStatement = useCallback((s: StatementScope | null) => {
    setStatementOnly(s);
    if (s) { setRangeOnly(null); if (s.month !== NOT_ON_STATEMENT) setMonthOnly(s.month); }
  }, []);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [waiting, setWaiting] = useState<Expense[]>([]);
  // To do (review B1): the caller's own Missing receipt / Draft / Sent back from every month, not only the one on screen.
  const [todo, setTodo] = useState<Expense[]>([]);
  const [holders, setHolders] = useState<{ id: string; name: string; active: boolean }[]>([]);
  // A receipt a link named (push / email) that is on none of the lists above: read on its own, kept current by `place`.
  const [pinned, setPinned] = useState<Expense | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [waitingError, setWaitingError] = useState('');
  const [todoError, setTodoError] = useState('');
  /** The server's list stopped at its cap, so the totals and pages are of a slice (R8). */
  const [truncated, setTruncated] = useState(false);
  /** The newest Waiting for me / To do read: an older answer that comes in later is dropped (review 2026-12-12, R4 / R10). */
  const waitingSeq = useRef(0);
  const todoSeq = useRef(0);
  /** The id the screen made for the receipt it is saving: kept for a retry of the same one, so a lost answer can't double it (R5). */
  const pendingAdd = useRef<{ fingerprint: string; id: string } | null>(null);
  const asked = useRef('');

  // Opening (2026-12-23, speed plan phase 1): ONE call brings the login, the period's list, Waiting for me, To do and the people
  // lists, from the period and statement kept on this device (read before the login is known, so nothing waits for it). A server
  // without that route, or an answer that isn't one, goes back to the separate reads below — what the page did until then.
  const uid = String(user?.id || user?._id || '');
  /** The key of the list the opening call already brought: `load` takes it once instead of asking again. */
  const seeded = useRef('');
  /** Waiting / To do / the people lists came with the opening call: the first read of them is skipped. */
  const bootSeed = useRef(false);
  useEffect(() => {
    let live = true;
    const apply = (res: Me) => {
      // The period kept from last time (savedFilters.ts), else this month.
      let raw: string | null = null;
      try { raw = res.user?.id ? localStorage.getItem(savedPeriodKey(String(res.user.id))) : null; } catch { /* private mode */ }
      const kept = parseSavedPeriod(raw, res.today);
      setMe(res); setMonthOnly(kept.month); setRangeOnly(kept.range);
      // The statement picked earlier in this session (not kept longer: a statement is something being closed right now).
      let picked: StatementScope | null = null;
      try {
        const s = res.user?.id ? JSON.parse(sessionStorage.getItem(statementKey(String(res.user.id))) || 'null') : null;
        // Both banks (2026-12-18): a pick saved with one bank before then is read as the month alone; the Card filter narrows.
        if (s && (s.month === NOT_ON_STATEMENT || isStatementMonth(s.month))) { picked = { issuer: '', month: s.month }; setStatementOnly(picked); }
      } catch { /* private mode / junk: no statement */ }
      return { kept, picked: canStatements ? picked : null };
    };
    const separately = () => {
      api.loadMe()
        .then((res) => { if (live) apply(res); })
        .catch((e: Error) => { if (live) { setError(e.message); setLoading(false); } });
    };
    if (!uid) { separately(); return () => { live = false; }; }

    // What the first read asks for: the kept period and statement, checked against today on the branch's clock.
    let raw: string | null = null;
    let rawStatement: string | null = null;
    try { raw = localStorage.getItem(savedPeriodKey(uid)); rawStatement = sessionStorage.getItem(statementKey(uid)); } catch { /* private mode */ }
    const askedFor = parseSavedPeriod(raw, new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }));
    let askedStatement: StatementScope | null = null;
    try {
      const s = JSON.parse(rawStatement || 'null');
      if (canStatements && s && (s.month === NOT_ON_STATEMENT || isStatementMonth(s.month))) askedStatement = { issuer: '', month: s.month };
    } catch { /* junk: no statement */ }
    const keyOf = (period: { month: string; range: { from: string; to: string } | null }, st: StatementScope | null) =>
      `${viewAll ? 'all' : 'mine'}|${scopeKey(st) || (period.range ? `${period.range.from}..${period.range.to}` : period.month)}`;
    const askedKey = keyOf(askedFor, askedStatement);

    api.loadBootstrap({
      ...(askedFor.range ? { from: askedFor.range.from, to: askedFor.range.to } : { month: askedFor.month }),
      ...(askedStatement ? { statementMonth: askedStatement.month } : {})
    }).then((boot) => {
      if (!live) return;
      if (!boot || !boot.me || !boot.me.user || !boot.list || !boot.waiting) { separately(); return; }
      const { kept, picked } = apply(boot.me);
      // The list came for the period asked; if the login's own clock moved it, `load` reads it again.
      if (keyOf(kept, picked) === askedKey) {
        seeded.current = askedKey;
        asked.current = askedKey;
        if (boot.list.ok) { setExpenses(boot.list.data.expenses || []); setTruncated(Boolean(boot.list.data.truncated)); } else setError(boot.list.message);
        setLoading(false);
      }
      waitingSeq.current += 1; todoSeq.current += 1;
      if (boot.waiting.ok) setWaiting(boot.waiting.data.expenses || []); else if (approver) setWaitingError(boot.waiting.message || 'Couldn’t load the receipts waiting for you.');
      if (boot.todo) { if (boot.todo.ok) setTodo(boot.todo.data.expenses || []); else setTodoError(boot.todo.message || 'Couldn’t load the receipts you still have to finish.'); }
      if (boot.cardholders?.ok) setHolders(boot.cardholders.data.holders || []);
      if (boot.addForHolders?.ok) setAddHolders(boot.addForHolders.data.holders || []);
      bootSeed.current = true;
    }).catch(() => { if (live) separately(); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per person: the rest is what that person's permissions say when it opens
  }, [uid]);

  // Whatever period is on screen is kept for next time, per person (a refresh opens on it).
  const periodKey = savedPeriodKey(String(me?.user?.id || ''));
  useEffect(() => {
    if (!periodKey || !month) return;
    try { localStorage.setItem(periodKey, JSON.stringify({ month, range })); } catch { /* private mode: not kept */ }
  }, [periodKey, month, range]);

  // Kept for the session, per person; dropped for anyone without the Amex check.
  const picked = canStatements ? statement : null;
  const statementStore = statementKey(String(me?.user?.id || ''));
  useEffect(() => {
    if (!statementStore || !me) return;
    try { if (picked) sessionStorage.setItem(statementStore, JSON.stringify(picked)); else sessionStorage.removeItem(statementStore); } catch { /* private mode: not kept */ }
  }, [statementStore, me, picked]);
  const pickedKey = scopeKey(picked);

  const scope = viewAll ? 'all' : 'mine';
  const load = useCallback(async () => {
    if (!month) return;
    const key = `${scope}|${pickedKey || (range ? `${range.from}..${range.to}` : month)}`;
    // The opening call already brought this list: take it once, and every later change reads as before.
    if (seeded.current === key) { seeded.current = ''; return; }
    asked.current = key;
    setLoading(true);
    setError('');
    try {
      const res = await api.listExpenses(scope, month, range, picked);
      if (asked.current === key) { setExpenses(res.expenses); setTruncated(Boolean(res.truncated)); }
    } catch (e) {
      if (asked.current === key) setError((e as Error).message);
    } finally {
      if (asked.current === key) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `picked` is read through its key
  }, [scope, month, range, pickedKey]);
  useEffect(() => { load(); }, [load]);

  // Waiting for me: approvers' receipts, and questions asked of anyone (a manager without Approve may be
  // asked too), so everyone asks once; only an approver is told when it fails. (Read after the month's list, below.)
  const loadWaiting = useCallback(async () => {
    const seq = ++waitingSeq.current;
    setWaitingError('');
    try {
      const res = await api.listExpenses('waiting', '', null, picked);
      if (seq === waitingSeq.current) setWaiting(res.expenses);
    } catch (e) {
      if (approver && seq === waitingSeq.current) setWaitingError((e as Error).message || 'Couldn’t load the receipts waiting for you.');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `picked` is read through its key
  }, [approver, pickedKey]);

  const loadTodo = useCallback(async () => {
    if (!can(user, CARD_RECEIPTS.USE)) return;
    const seq = ++todoSeq.current;
    setTodoError('');
    try {
      const res = await api.listExpenses('todo', '');
      if (seq === todoSeq.current) setTodo(res.expenses || []);
    } catch (e) {
      // Earlier months' Missing / Sent-back rows come only from this read, so a failure is said, not hidden (R10).
      if (seq === todoSeq.current) setTodoError((e as Error).message || 'Couldn’t load the receipts you still have to finish.');
    }
  }, [user]);

  // Everyone with a card in view (the Cardholder filter) and who a receipt can be added for (Add for others).
  const canAddForOthers = can(user, CARD_RECEIPTS.ADD_FOR_OTHERS);
  const [addHolders, setAddHolders] = useState<AddableHolder[]>([]);

  // Opening the page (2026-12-11): the month's list is the only thing the person is waiting for, so it goes first and the rest
  // are read after it, ONE AT A TIME. They used to go out all at once, and each one the server couldn't answer with an
  // instance it already had started a new one (a Lambda cold start, about 4 s apiece). Read one after another they reuse
  // the instance that just answered the list. Waiting for me and To do come first (a count on a tab, a card above the list).
  const [firstListIn, setFirstListIn] = useState(false);
  useEffect(() => { if (month && !loading) setFirstListIn(true); }, [month, loading]);
  useEffect(() => {
    if (!firstListIn) return undefined;
    // They came with the opening call: skip the first read only (a later change of what they are for reads them again).
    if (bootSeed.current) { bootSeed.current = false; return undefined; }
    let live = true;
    (async () => {
      await loadWaiting();
      if (!live) return;
      await loadTodo();
      if (!live) return;
      if (viewAll) {
        try { const r = await api.listCardholders(); if (live) setHolders(r.holders); } catch { /* the filter falls back to who has expenses */ }
      }
      if (!live) return;
      if (canAddForOthers) {
        try { const r = await api.getAddForHolders(); if (live) setAddHolders(r.holders); } catch { /* the form still adds your own */ }
      }
    })();
    return () => { live = false; };
  }, [firstListIn, loadWaiting, loadTodo, viewAll, canAddForOthers]);

  /** Read one receipt by id (a link named it) so it can be opened whatever month or list it is on. Throws when it isn't the person's to see. */
  const pin = useCallback(async (id: string) => { const r = await api.getExpense(id); setPinned(r.expense); return r.expense; }, []);

  const reload = useCallback(() => { load(); loadWaiting(); loadTodo(); }, [load, loadWaiting, loadTodo]);

  // Waiting for me and To do change while the page sits open (a receipt sent for approval, a statement upload's Missing
  // rows): read them again when the person comes back to the tab or the app (2026-11-24), at most every 30 s.
  const lastFresh = useRef(Date.now());
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFresh.current < REFRESH_GAP_MS) return;
      lastFresh.current = Date.now();
      loadWaiting();
      loadTodo();
    };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, [loadWaiting, loadTodo]);

  /** Puts a saved expense in place everywhere it shows. */
  const place = (e: Expense) => {
    setPinned((p) => (p && p.id === e.id ? e : p));
    setExpenses((list) => {
      // Someone else's expense (approved from Waiting for me) joins the list only with View all.
      // On a statement the list is what the statement answers, which a save can't change: a receipt already there is updated, none joins.
      const inMonth = picked ? list.some((x) => x.id === e.id) : (range ? inRange(e.date, range.from, range.to) : monthOf(e.date) === month) && (canAll || e.mine || list.some((x) => x.id === e.id));
      const without = list.filter((x) => x.id !== e.id);
      return inMonth ? [e, ...without].sort((a, b) => b.date.localeCompare(a.date)) : without;
    });
    setTodo((list) => {
      const still = e.mine && !e.voided && isTodo(e);
      const without = list.filter((x) => x.id !== e.id);
      return still ? [e, ...without].sort((a, b) => b.date.localeCompare(a.date)) : without;
    });
    setWaiting((list) => {
      const mine = e.status === 'waiting' && !e.voided && reasonOf(e) !== null;
      if (!mine) return list.filter((x) => x.id !== e.id);
      if (picked && !list.some((x) => x.id === e.id)) return list;
      return list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? e : x)) : [e, ...list];
    });
  };

  /** A write: the answer is put in place; a 409 `changed` reloads, so the screen shows the receipt as it is now. */
  const run = async (fn: () => Promise<{ expense: Expense }>) => {
    try {
      const r = await fn();
      place(r.expense);
      return r.expense;
    } catch (e) {
      if (api.isChanged(e)) reload();
      throw e;
    }
  };

  /** It answered a bank charge: that charge's Missing receipt row is gone (voided on the server). */
  const dropMissing = (id?: string) => {
    if (!id) return;
    setExpenses((list) => list.filter((x) => x.id !== id));
    setTodo((list) => list.filter((x) => x.id !== id));
  };
  const add = async (body: ExpenseBody) => {
    // One id per receipt being saved (R5): a retry of the same body after a lost answer carries the id the first try did, so the
    // server answers `alreadySaved` instead of a duplicate warning. "Save anyway" doesn't make it a different receipt.
    const { confirmRepeat: _again, ...same } = body as ExpenseBody & { confirmRepeat?: unknown };
    const fingerprint = JSON.stringify(same);
    if (pendingAdd.current?.fingerprint !== fingerprint) pendingAdd.current = { fingerprint, id: newVisitId() };
    const r = await api.addExpense(pendingAdd.current.id, body);
    pendingAdd.current = null;
    dropMissing(r.replacedMissing);
    place(r.expense);
    return r.expense;
  };
  /** Add several: one receipt with the id the screen made (a retry answers `alreadySaved`), saved like any other. */
  const addOne = async (id: string, body: ExpenseBody) => {
    const r = await api.addExpense(id, body);
    dropMissing(r.replacedMissing);
    place(r.expense);
    return { expense: r.expense, matchedMissing: Boolean(r.replacedMissing) };
  };
  /** "Update the saved one": the saved receipt takes the new one's photo, total and category; the answer is put in place. */
  const mergeOne = (savedId: string, body: ExpenseBody) => run(async () => { const r = await api.mergeExpense(savedId, body); dropMissing(r.replacedMissing); return r; });
  // A corrected day or total may answer a charge too (the server looks again).
  const edit = (id: string, body: ExpenseBody, seen?: string) => run(async () => { const r = await api.editExpense(id, body, seen); dropMissing(r.replacedMissing); return r; });
  /** "This is my receipt" on a Missing receipt row (review B2): the row goes, the receipt shows as the server left it. */
  const matchToCharge = (missing: Expense, receiptId: string) => run(async () => { const r = await api.matchReceiptToCharge(missing.id, receiptId); dropMissing(r.replacedMissing); return r; });
  const approve = (e: Expense, comment: string) => run(() => api.approveExpense(e.id, comment, e.updatedAt));
  const sendBack = (e: Expense, comment: string, reason = '') => run(() => api.sendBackExpense(e.id, comment, e.updatedAt, reason));
  const ask = (e: Expense, to: string, question: string) => run(() => api.askAboutExpense(e.id, to, question, e.updatedAt));
  const withdrawAsk = (e: Expense) => run(() => api.withdrawAsk(e.id, e.updatedAt));
  const answer = (e: Expense, text: string) => run(() => api.answerAsk(e.id, text, e.updatedAt));
  const returnToAccounting = (e: Expense, text: string) => run(() => api.returnAsk(e.id, text, e.updatedAt));
  const markNoReceipt = (e: Expense, body: api.NoReceiptBody) => run(() => api.markNoReceipt(e.id, body, e.updatedAt));
  const unmarkNoReceipt = (e: Expense) => run(() => api.unmarkNoReceipt(e.id, e.updatedAt));
  /** "Charge changed, please verify": the receipt as the server left it replaces the one on screen; "Not this charge" also reloads, since the charge got a new Missing row. */
  const acceptChange = (e: Expense) => run(() => api.acceptChargeChange(e.id, e.updatedAt));
  const releaseChange = (e: Expense) => run(async () => { const r = await api.releaseChargeChange(e.id, e.updatedAt); reload(); return r; });
  const reopen = (e: Expense, reason: string) => run(() => api.reopenExpense(e.id, reason, e.updatedAt));
  const fillDetails = (e: Expense, body: DetailsBody) => run(() => api.fillExpenseDetails(e.id, body, e.updatedAt));
  /** Delete for good: the receipt leaves every list here at once. */
  const deleteOne = async (e: Expense, reason: string) => {
    try {
      await api.deleteExpense(e.id, reason);
    } catch (err) {
      if (api.isChanged(err)) reload();
      throw err;
    }
    dropMissing(e.id);
    setWaiting((list) => list.filter((x) => x.id !== e.id));
  };
  const voidOne = (e: Expense, reason: string) => run(() => api.voidExpense(e.id, reason, e.updatedAt));
  /** Send reminder…: the server's summary; the lists reload so "Reminded today" shows. */
  const remind = async (body: RemindBody) => {
    const r = await api.remindExpenses(body);
    reload();
    return r;
  };

  return {
    me, month, setMonth, range, setRange, statement: picked, setStatement, canStatements, expenses, waiting, todo, pinned, pin, waitingError, todoError, truncated, holders, addHolders, loading: loading || !me, error, viewAll, teamOnly, approver,
    reload, add, addOne, mergeOne, edit, matchToCharge, nearReceipts: api.nearReceipts, approve, sendBack, ask, withdrawAsk, answer, returnToAccounting, reopen, fillDetails, markNoReceipt, unmarkNoReceipt, acceptChange, releaseChange, voidOne, deleteOne, remind,
    askTargets: api.askTargets, upload: api.uploadReceipt, scan: api.scanReceipt, usualCategories: api.usualCategories
  };
}

export type CardReceiptsData = ReturnType<typeof useCardReceipts>;
