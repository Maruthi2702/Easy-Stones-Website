import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Upload } from 'lucide-react';
import RowMenu from '../../../components/shared/RowMenu';
import DashboardSearch from '../../../components/shared/DashboardSearch';
import Pagination from '../../../components/shared/Pagination';
import { usePagination } from '../../../components/shared/paginationConfig';
import { formatMoney, monthLabel, usDate } from '../../../utils/cardReceipts';
import { History } from 'lucide-react';
import { groupByDay } from '../phoneList';
import { lineStatusLabel, suggestHolder, type Issuer, type LineStatus } from '../../../utils/amexStatement';
import type { LineStage } from '../../../utils/statementStage';
import { checkAgainstSummary, cycleBadge, explainByAdjustments, movedWords, statementMonthLabel, statementTotals, summaryBreakdown, type BankSummary } from '../../../utils/statementMonth';
import StatementLedger from './StatementLedger';
import { writeStatementExcel } from './statementExcel';
import * as api from './statementsApi';
import {
  BANK_KEYS, BANK_NAMES, MATCH_FILTERS, type MatchFilter, type StatusFilter, bandIndex, statusChoicesOf, branchClass, categoryParts, holderOfLine, ledgerOf, linePeople, linesOfBank, monthPeriodOf, periodLabel, shortDay, statusWord, unsetCardsNote, visibleLines
} from './statementsView';
import AmexUploadForm from './AmexUploadForm';
import { useRefreshOnReturn } from '../useRefreshOnReturn';
import UnknownCards from './UnknownCards';
import FilterMenu from '../components/FilterMenu';
import LocationFilter from '../../../components/shared/LocationFilter';
import { FormPicker, FormSearchPicker, SegmentedToggle } from '../../../components/shared/form/FormControls';
import PeopleField from '../../../components/shared/people/PeopleField';
import usePeopleFilter from '../../../components/shared/people/usePeopleFilter';
import { useStaffList } from '../../../api/salesRepOptions';
import { savedPeopleKey } from '../savedFilters';
import type { ReceiptsUser } from '../types';
import type { StatementLine, StatementUpload, StatementsView, UploadResult } from './statementsApi';
import './Statements.css';

/** The Status filter's dot by status (the same colours as the row and the Status column). */
const DOT: Record<LineStatus, string> = { missing: 'miss', matched: 'ok', awaiting: 'wait', no_card: 'back', unassigned: 'back', before_start: 'none', no_receipt: 'none', refunded: 'none', dismissed: 'none' };

const BANK_KEY = 'ccr-statements-bank';
const savedBank = (): Issuer => {
  try { const v = window.localStorage.getItem(BANK_KEY); return v === 'encore' ? 'encore' : 'amex'; } catch { return 'amex'; }
};

/** A line's Status column: the server's stage, or (an older server) the status's own words. */
const stageOf = (l: StatementLine): LineStage => l.stage ?? { tone: DOT[l.status] as LineStage['tone'], label: statusWord(l.status, lineStatusLabel(l.status)), detail: '' };

/**
 * Credit Card Receipts → Statements (the card check). Design: claude.ai artifact "Statement row colours"
 * (https://claude.ai/artifact/GSbdExUZTArcH7EgsDWQjP, board C; owner 2026-11-24): the Customers tab's look —
 * its search and gold button in the page header, Bank / Status / Cardholder dropdowns on the tab row
 * (`headSlot` / `tabSlot`, portaled into the page's own header so nothing floats outside it), and its table
 * spacing. Rows carry no colour (every row is a statement line); the Status column says where the
 * receipt is in its approvals (statementStage.ts). Amex and Encore stay apart (one bank at a time, no "All").
 */
const VIEW_FRESH_MS = 30_000;
const viewCache = new Map<string, { view: StatementsView; at: number }>();
/** For tests: forget every remembered answer. */
export const clearStatementsCache = () => viewCache.clear();

export default function StatementsPanel({ month, today = '', isPhone, canCards, canExport = false, onOpenCards, onAssignCard, onSaved, headSlot = null, tabSlot = null, onCount, onPeriod, bank: bankFollow, onBank, statusRequest, uploadRequest = 0, currentUser = null, viewerId = '', teamOnly = false }: {
  month: string; /** The branch's today, for the phone's day headings. */ today?: string; isPhone: boolean; canCards: boolean; onOpenCards: () => void;
  /** Opens Cards on one card with its Assign form ready (the page's `assignCard`); without it the notice sends you to Cards. */
  onAssignCard?: (card: { id: string; label: string }) => void; onSaved: (text: string) => void;
  /** The page header's tools box: the search and Upload statement go there (desktop). */
  headSlot?: HTMLElement | null;
  /** The tab row's right side: the Bank, Status and Cardholder dropdowns go there (desktop). */
  tabSlot?: HTMLElement | null;
  /** How many lines the bank on screen has, for the count beside the page title. */
  onCount?: (n: number | null) => void;
  /** May download the statement (Export or Export all, 2026-12-11). */
  canExport?: boolean;
  /** The statement's period on screen ("Amex · Oct 30 – Nov 27, 2026"), for the month bar above the tabs. */
  onPeriod?: (text: string) => void;
  /** A statement picked in Period (2026-12-11): the bank on screen follows it, and a change here is told back. */
  bank?: Issuer; onBank?: (bank: Issuer) => void;
  /** The tie-out strip's "Show in Statements →": filter to those lines. `n` makes the same ask twice count. */
  statusRequest?: { status: string; n: number } | null;
  /** The strip's Upload statement: opens the upload form each time this goes up. */
  uploadRequest?: number;
  /** Who is looking, for the Cardholder field (the same People field as Expenses). */
  currentUser?: ReceiptsUser | null; viewerId?: string; teamOnly?: boolean;
}) {
  const cacheKey = `${viewerId}|${month}`;
  const [view, setView] = useState<StatementsView | null>(() => viewCache.get(cacheKey)?.view ?? null);
  const [loading, setLoading] = useState(() => !viewCache.has(cacheKey));
  const [error, setError] = useState('');
  const [bank, setBank] = useState<Issuer>(savedBank);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [category, setCategory] = useState('');
  const [matched, setMatched] = useState<MatchFilter>('');
  const [uploading, setUploading] = useState(false);
  const pager = usePagination();

  // Review 2026-11-30: only the newest request may show its answer — a slow October reply must not replace November's.
  const latest = useRef(0);
  // Coming back to the tab shows the last answer for this month at once and only asks again when it is older than
  // VIEW_FRESH_MS (owner, 2026-12-12: "statements are loading on every tab switch"); a save here always asks (`force`).
  const load = useCallback(async (force = true) => {
    const hit = viewCache.get(cacheKey);
    if (hit) {
      setView(hit.view); setLoading(false);
      if (!force && Date.now() - hit.at < VIEW_FRESH_MS) return;
    }
    const mine = ++latest.current;
    if (!hit) setLoading(true);
    try {
      const next = await api.loadStatements(month);
      if (mine !== latest.current) return;
      viewCache.set(cacheKey, { view: next, at: Date.now() });
      setView(next); setError('');
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [month, cacheKey]);
  useEffect(() => { load(false); }, [load]);
  // Back on the tab: read the month again if what is on screen is older than VIEW_FRESH_MS (2026-12-18; no spinner, the lines stay).
  useRefreshOnReturn(() => { load(false); });
  const { resetPage } = pager;

  // The People field is set up below (it needs the lines); resets reach it through this.
  let peopleReset = () => {};
  const pickBank = (b: string) => {
    const next: Issuer = b === 'encore' ? 'encore' : 'amex';
    setBank(next); setStatus('all'); peopleReset(); setCategory(''); setMatched('');
    try { window.localStorage.setItem(BANK_KEY, next); } catch { /* remembering is a convenience */ }
    onBank?.(next);
  };
  // Follow the bank of the statement picked in Period, and the strip's asks.
  useEffect(() => { if (bankFollow && bankFollow !== bank) { setBank(bankFollow); setStatus('all'); peopleReset(); setCategory(''); setMatched(''); } }, [bankFollow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (statusRequest) { setSearch(''); peopleReset(); setCategory(''); setMatched(''); setStatus(statusRequest.status as StatusFilter); } }, [statusRequest]);
  useEffect(() => { if (uploadRequest > 0) setUploading(true); }, [uploadRequest]);

  const bankLines = useMemo(() => linesOfBank(view?.lines || [], bank), [view?.lines, bank]);
  // One People field for the cardholder, the Expenses panel's own (owner, 2026-12-11): the holders of this bank's lines, with their branches.
  const staff = useStaffList();
  const peopleOptions = useMemo(() => linePeople(bankLines, staff, currentUser), [bankLines, staff, currentUser]);
  const meId = peopleOptions.some((p) => p.value === viewerId) ? viewerId : '';
  const peopleFilter = usePeopleFilter({
    options: peopleOptions, me: meId, start: 'team', label: 'Cardholder', storageKey: savedPeopleKey(viewerId) ? `${savedPeopleKey(viewerId)}:statements` : undefined, storage: 'local',
    teamLabel: teamOnly ? 'My team' : 'All cardholders', hideMe: !meId
  });
  peopleReset = peopleFilter.reset;
  const people = peopleFilter.value;
  const { base, rows, counts, categories, categoryAll, matches } = useMemo(() => visibleLines(bankLines, { search, status, people, category, matched }), [bankLines, search, status, people, category, matched]);
  useEffect(() => { resetPage(); }, [month, bank, search, status, people, category, matched, resetPage]);
  useEffect(() => { onCount?.(view ? bankLines.length : null); }, [onCount, view, bankLines.length]);
  useEffect(() => () => onCount?.(null), [onCount]);
  const paged = rows.slice((pager.currentPage - 1) * pager.rowsPerPage, pager.currentPage * pager.rowsPerPage);
  const last = view?.imports.find((i) => i.issuer === bank);
  const allImports = useMemo(() => linesOfBank(view?.imports || [], bank), [view?.imports, bank]);
  const unsetOf = (b: Issuer) => (view?.unknownCards || []).filter((c) => c.issuer === b);
  const unset = unsetOf(bank);
  // Only the chosen statement month's missing receipts are shown (owner, 2026-12-11), never the other months' (an older server sends only the all-months total).
  const missing = view?.missingMonthByBank?.[bank] ?? view?.missingByBank?.[bank];
  const name = BANK_NAMES[bank];

  // The statement month (2026-12-11, src/utils/statementMonth.ts): its uploads, its period, what it adds up to and the bank's own summary.
  const monthUploads = useMemo(() => linesOfBank(view?.monthImports || [], bank), [view?.monthImports, bank]);
  // The uploads log follows the month on screen (2026-12-11); "All months" is the whole log. An older server sends no month list, so it shows everything.
  const [uploadScope, setUploadScope] = useState<'month' | 'all'>('month');
  useEffect(() => { setUploadScope('month'); }, [month, bank]);
  const monthScoped = Boolean(view?.monthImports) && uploadScope === 'month';
  const bankImports = monthScoped ? monthUploads : allImports;
  // An upload log row under one statement shows that statement's days; a file over several statements shows its whole range only under "All months".
  const uploadPeriod = (i: StatementUpload) => {
    const p = monthScoped ? monthPeriodOf([i], monthDays) : null;
    return p ? periodLabel(p.from, p.to) : periodLabel(i.periodFrom, i.periodTo);
  };
  const monthDays = useMemo(() => bankLines.map((l) => l.date), [bankLines]);
  const period = useMemo(() => monthPeriodOf(monthUploads, monthDays), [monthUploads, monthDays]);
  const totals = useMemo(() => statementTotals(bankLines), [bankLines]);
  // The bank's figures are one file's: the newest upload on this statement that carries a summary, while the lines add up across every upload.
  const summaryUpload = monthUploads.find((u) => u.summary?.bank);
  const bankSummary: BankSummary | null = summaryUpload?.summary?.bank ?? null;
  const summaryCheck = bankLines.length ? checkAgainstSummary(totals, bankSummary) : null;
  const periodText = period ? `${name} · ${periodLabel(period.from, period.to)}` : '';
  useEffect(() => { onPeriod?.(periodText); }, [onPeriod, periodText]);
  useEffect(() => () => onPeriod?.(''), [onPeriod]);
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    try {
      const r = await api.loadStatementExport(month, bank);
      await writeStatementExcel(r.lines, month, bank, bankSummary);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDownloading(false);
    }
  };
  // One upload's own file (2026-12-17): the uploads log's Download, for people who may export.
  const [fetching, setFetching] = useState('');
  const downloadFile = async (id: string) => {
    setFetching(id);
    try {
      const { blob, name } = await api.downloadUploadFile(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFetching('');
    }
  };
  const fileButton = (i: StatementUpload) => (canExport && i.hasFile ? (
    <button type="button" className="ccr-st-dl" disabled={fetching === i.id} onClick={() => downloadFile(i.id)}
      aria-label={`Download ${i.fileName || 'the uploaded file'}`}>
      <Download size={14} aria-hidden="true" />{fetching === i.id ? 'Preparing…' : 'Download'}
    </button>
  ) : null);
  const monthName = statementMonthLabel(month).split(' ')[0];
  const downloadLabel = downloading ? 'Preparing…' : `Download ${monthName} statement`;

  const uploaded = (r: UploadResult) => {
    setUploading(false);
    const made = r.check.created;
    const moved = movedWords(r.moved, r.statementMonth);
    onSaved(`Checked ${r.lines.toLocaleString()} lines${made ? ` · ${made} Missing receipt ${made === 1 ? 'row' : 'rows'} made` : ''}${moved ? ` · ${moved}` : ''}`);
    load();
  };

  const statusChoices = [{ value: 'all', label: 'All', count: base.length },
    ...statusChoicesOf(counts).map((s) => ({ value: s.key as string, label: s.label, count: counts[s.key]?.count ?? 0 }))];
  const bankChoices = BANK_KEYS.map((b) => ({ value: b, label: BANK_NAMES[b], count: linesOfBank(view?.lines || [], b).length }));

  // The Bank dropdown stays on the tab row (a computer); every other narrowing is in the one round Filters icon, laid out
  // like Expenses' panel (owner, 2026-12-11, "keep the same filters from expenses"): Card (a phone only), Cardholder, Status, Category.
  const bankMenu = <FilterMenu label="Bank" value={bank} choices={bankChoices} onChange={pickBank} />;
  const filterNode = (
    <LocationFilter
      options={[]} value="" onChange={() => {}} wide phoneSheet
      active={status !== 'all' || peopleFilter.active || Boolean(category) || Boolean(matched)}
      activeCount={(status !== 'all' ? 1 : 0) + (peopleFilter.active ? 1 : 0) + (category ? 1 : 0) + (matched ? 1 : 0)}
      onClear={() => { setStatus('all'); peopleReset(); setCategory(''); setMatched(''); }}
      doneLabel={rows.length ? `Show ${rows.length.toLocaleString()} line${rows.length === 1 ? '' : 's'}` : 'No lines match'}
    >
      <div className="fm-tokens ccr-fields">
        <div className="lf-group" role="group" aria-labelledby="ccr-s-bank">
          <span className="lf-group-label" id="ccr-s-bank">Card</span>
          <SegmentedToggle<string> label="Card" value={bank} onChange={pickBank}
            options={bankChoices.map((b) => ({ value: b.value, label: `${b.label} · ${b.count}` }))} />
        </div>
        {peopleOptions.length > 1 ? <PeopleField {...peopleFilter.field} /> : null}
        <div className="lf-group">
          <label className="lf-group-label" htmlFor="ccr-s-status">Status</label>
          <FormPicker id="ccr-s-status" value={status} onChange={(v) => setStatus(v as StatusFilter)}
            options={statusChoices.map((c) => ({ value: c.value, label: `${c.value === 'all' ? 'Every status' : c.label} · ${c.count}` }))} sheetTitle="Status" keepInForm />
        </div>
        <div className="lf-group">
          <label className="lf-group-label" htmlFor="ccr-s-statement">Statement</label>
          <FormPicker id="ccr-s-statement" value={matched} onChange={(v) => setMatched(v as MatchFilter)}
            options={[{ value: '', label: `All · ${matches['']}` }, ...MATCH_FILTERS.map((m) => ({ value: m.key, label: `${m.label} · ${matches[m.key]}` }))]} sheetTitle="Statement" keepInForm />
        </div>
        <div className="lf-group">
          <label className="lf-group-label" htmlFor="ccr-s-category">Category</label>
          <FormSearchPicker id="ccr-s-category" value={category} onChange={setCategory}
            options={[{ value: '', label: `Every category · ${categoryAll}` }, ...categories.map((c) => ({ value: c.name, label: `${c.name} · ${c.count}` }))]}
            searchPlaceholder="Search categories" sheetTitle="Category" maxResults={200} keepInForm />
        </div>
      </div>
    </LocationFilter>
  );
  // Upload statement lives in the round ⋯ at every size (owner, 2026-12-11), as Expenses' exports do.
  const moreNode = <RowMenu label="More" items={[{ key: 'upload', label: 'Upload statement', icon: Upload, onClick: () => setUploading(true) }]} />;
  const searchBox = (
    <DashboardSearch value={search} onChange={setSearch} label={`Search ${name} lines`} placeholder="Search merchant, cardholder, card"
      count={search ? `${base.length} of ${bankLines.length}` : null} />
  );

  const notice = unset.length ? (
    canCards ? (
      <div className="ccr-st-warn" role="status">
        <span><b>{unsetCardsNote(unset.length, bank)}.</b> Their charges show as Card not set up until a holder is chosen.</span>
        <button type="button" className="ccr-btn" onClick={onOpenCards}>Set up in Cards</button>
      </div>
    ) : (
      <UnknownCards cards={unset} people={view?.people || []} onSetUp={async (digits, userId, replace, issuer) => {
        const r = await api.setUpCard(digits, userId, replace, issuer);
        onSaved(r.check.created ? `Card set up · ${r.check.created} Missing receipt ${r.check.created === 1 ? 'row' : 'rows'} made` : 'Card set up');
        load();
      }} />
    )
  ) : null;

  // Cards that are set up but nobody holds (2026-12-12): their charges get no Missing receipt row, so say so where the statement is read.
  const unheld = (view?.unheldCards || []).filter((c) => c.issuer === bank);
  const showUnheld = (c?: api.UnheldCard) => { setStatus('missing'); peopleReset(); setCategory(''); setSearch(c ? c.label : unheld.length === 1 ? unheld[0]!.label : ''); };
  // Option B of the "Card nobody holds" canvas: a header, then one row per card (who Amex says it is, the closest staff match, Show / Assign).
  const unheldNotice = unheld.length ? (
    <section className="ccr-nh" role="status" aria-label="Cards nobody holds">
      <header className="ccr-nh-head">
        <i className="ccr-nh-dot" aria-hidden="true" />
        <span><b>Cards nobody holds · {unheld.length}</b> <span className="ccr-nh-sub">Their charges read Missing receipt, but no row is made for anyone until a holder is assigned.</span></span>
      </header>
      {unheld.map((c) => {
        const match = suggestHolder(view?.people || [], c.cardMember);
        return (
          <div key={c.cardId} className="ccr-nh-row">
            <div className="ccr-nh-card"><b>{c.label}</b><span>{BANK_NAMES[c.issuer]}</span></div>
            <div className="ccr-nh-what">
              <span>{c.charges.toLocaleString()} {c.charges === 1 ? 'charge' : 'charges'} · {formatMoney(c.cents)} · {c.first === c.last ? shortDay(c.first) : `${shortDay(c.first)} – ${shortDay(c.last)}`}</span>
              <span className="ccr-nh-note">{BANK_NAMES[c.issuer]} prints the Card Member as {c.cardMember || 'no name'} · {match ? `closest staff match: ${match.name}` : 'no staff match'}</span>
            </div>
            <div className="ccr-nh-acts">
              <button type="button" className="ccr-btn" onClick={() => showUnheld(c)}>Show</button>
              {canCards ? <button type="button" className="ccr-btn gold" onClick={() => (onAssignCard ? onAssignCard({ id: c.cardId, label: c.label }) : onOpenCards())}>Assign cardholder</button> : null}
            </div>
          </div>
        );
      })}
    </section>
  ) : null;

  const uploadsHeading = `${name} uploads${view?.monthImports ? ` · ${monthScoped ? `${statementMonthLabel(month)} statement` : 'all months'}` : ''} · ${bankImports.length.toLocaleString()}`;
  const scopeSwitch = view?.monthImports ? (
    <div className="ccr-st-scope" role="group" aria-label="Which uploads">
      <button type="button" className={monthScoped ? 'is-on' : ''} aria-pressed={monthScoped} onClick={() => setUploadScope('month')}>This statement</button>
      <button type="button" className={monthScoped ? '' : 'is-on'} aria-pressed={!monthScoped} onClick={() => setUploadScope('all')}>All months</button>
    </div>
  ) : null;
  const noUploads = (
    <div className="ccr-st-nouploads">
      <span>No {name} uploads for the {statementMonthLabel(month)} statement.</span>
      <button type="button" className="ccr-btn" onClick={() => setUploadScope('all')}>Show all months</button>
    </div>
  );
  const newest = [...monthUploads].sort((x, y) => String(y.at).localeCompare(String(x.at)))[0] ?? last;
  const uploadedLine = newest ? `Last uploaded ${shortDay(String(newest.at).slice(0, 10))}${newest.byName ? ` by ${newest.byName}` : ''}` : `No ${name} statement uploaded yet`;
  // The bank's Payments & Credits can leave out adjustment credits its own file still lists; when exactly those explain the gap, say so.
  const adjusted = summaryCheck ? explainByAdjustments(summaryCheck, bankLines.map((l) => ({ ...l, day: l.date }))) : null;
  const match = summaryCheck ? {
    ok: summaryCheck.matches,
    adjusted: Boolean(adjusted),
    text: summaryCheck.matches ? (isPhone ? `Matches ${name}` : `Matches ${name}’s summary`)
      : adjusted ? (isPhone ? `Matches ${name}, less ${formatMoney(Math.abs(adjusted.cents))}` : `Matches ${name}’s summary, less ${formatMoney(Math.abs(adjusted.cents))} of adjustments`)
      : (isPhone ? `Doesn’t match ${name}` : `Doesn’t match ${name}’s summary`),
    title: summaryCheck.rows.map((r) => `${r.label}: the lines ${formatMoney(r.lines)}, ${name} says ${formatMoney(r.bank)}`).join('\n'),
    breakdown: {
      bank: name,
      rows: summaryBreakdown(summaryCheck),
      adjustments: adjusted ? adjusted.lines : undefined,
      source: summaryUpload ? `${name}’s figures are from the ${shortDay(String(summaryUpload.at).slice(0, 10))} upload (${summaryUpload.fileName}, ${uploadPeriod(summaryUpload)}). The lines above add up across ${monthUploads.length === 1 ? 'that upload' : `all ${monthUploads.length} uploads`} on this statement.` : ''
    }
  } : (() => {
    // Encore has no summary sheet: its badge is the statement cycle the file names and whether every line of it is here.
    const c = bankLines.length ? cycleBadge(monthUploads, bankLines.length, name) : null;
    return c ? { ok: c.ok, text: isPhone ? c.short : c.text, title: c.title } : null;
  })();
  // The statement's figures: option B, the ledger (see StatementLedger.tsx). "Show them" turns the Status filter to what is still missing.
  const ledgerNode = bankLines.length ? (
    <StatementLedger ledger={ledgerOf(totals)} uploaded={uploadedLine} match={match} missing={missing ?? null} isPhone={isPhone} lines={bankLines.length}
      onShowMissing={() => { setStatus('missing'); peopleReset(); setCategory(''); setMatched(''); }}
      download={canExport ? { label: downloadLabel, busy: downloading, onClick: download } : null} />
  ) : <div className="ccr-st-meta"><span>{uploadedLine}</span></div>;

  // On a computer the search, Filters icon and ⋯ go into the page header and the Bank dropdown onto the tab row (as Expenses has its tools).
  const portaled = !isPhone && headSlot && tabSlot;
  // On a phone the Filters icon and the ⋯ go up beside the title; the search sits under the month.
  const phoneUp = isPhone && Boolean(headSlot);

  return (
    <div className="ccr-st">
      {portaled ? <>{createPortal(<>{searchBox}{filterNode}{moreNode}</>, headSlot)}{createPortal(bankMenu, tabSlot)}</> : (
        <>
          {searchBox}
          {phoneUp ? createPortal(<>{filterNode}<div className="ccr-more-sq">{moreNode}</div></>, headSlot!)
            : <div className="ccr-st-bar">{isPhone ? null : bankMenu}{filterNode}<span className="ccr-st-bar-end">{moreNode}</span></div>}
        </>
      )}

      {ledgerNode}
      {error ? <div className="ccr-note is-error" role="alert">{error}</div> : null}
      {notice}
      {unheldNotice}

      <div className={`ccr-box${loading ? ' is-loading' : ''}${isPhone && rows.length ? ' is-flat' : ''}`} aria-busy={loading}>
        {rows.length ? <Lines rows={paged} isPhone={isPhone} today={today} periodFrom={period?.from || ''} /> : (
          <div className="ccr-empty">
            {loading ? <span>Loading…</span> : base.length || peopleFilter.active ? <><h3>Nothing matches</h3><span>Clear the search or the filters.</span></>
              : <><h3>No {name} lines on the {monthLabel(month)} statement</h3><span>Upload {bank === 'encore' ? 'Encore’s transactions export' : 'Amex’s activity export'} for it to check it against the receipts.</span></>}
          </div>
        )}
      </div>
      <Pagination currentPage={pager.currentPage} totalPages={Math.max(1, Math.ceil(rows.length / pager.rowsPerPage))}
        onPageChange={pager.setCurrentPage} rowsPerPage={pager.rowsPerPage} onRowsPerPageChange={pager.setRowsPerPage} totalCount={rows.length} />

      {(allImports.length || bankImports.length) && isPhone ? (
        <details className="ccr-st-up">
          <summary><History size={17} aria-hidden="true" /><span>{uploadsHeading}</span></summary>
          {scopeSwitch}
          <div className="ccr-st-up-list">
            {bankImports.length ? bankImports.map((i) => (
              <div key={i.id} className={`ccr-st-up-row${i.added ? '' : ' is-nochange'}`}>
                <b>{usDate(String(i.at).slice(0, 10))} · {i.byName}</b>
                <span>{uploadPeriod(i)} · {i.lines.toLocaleString()} lines, {i.added ? `${i.added.toLocaleString()} new` : 'no new lines'} · {formatMoney(i.chargesCents)}</span>
                {fileButton(i)}
              </div>
            )) : noUploads}
          </div>
        </details>
      ) : null}

      {(allImports.length || bankImports.length) && !isPhone ? (
        <div className="ccr-box">
          <h2 className="ccr-st-h ccr-st-uh"><span>{uploadsHeading}</span>{scopeSwitch}</h2>
          {bankImports.length ? (
            <div className="ccr-table-wrap">
              <table className="ccr-table ccr-st-uploads">
                <thead><tr><th>Uploaded</th><th>Period</th>{monthScoped ? null : <th>Statement</th>}<th className="ccr-col-wide">File</th><th className="ccr-num">Lines</th><th className="ccr-num">New</th><th className="ccr-num">Charges</th><th>By</th>{canExport ? <th><span className="ccr-sr">File</span></th> : null}</tr></thead>
                <tbody>
                  {bankImports.map((i) => (
                    <tr key={i.id} className={i.added ? '' : 'is-nochange'}>
                      <td>{usDate(String(i.at).slice(0, 10))}</td>
                      <td>{uploadPeriod(i)}</td>
                      {monthScoped ? null : <td>{i.statementMonth ? statementMonthLabel(i.statementMonth) : ''}</td>}
                      <td className="ccr-col-wide ccr-st-file">{i.fileName}</td>
                      <td className="ccr-num">{i.lines.toLocaleString()}</td>
                      <td className="ccr-num">{i.added ? i.added.toLocaleString() : <span className="ccr-st-none">No new lines</span>}</td>
                      <td className="ccr-num">{formatMoney(i.chargesCents)}</td>
                      <td>{i.byName}</td>
                      {canExport ? <td className="ccr-st-dlcell">{fileButton(i) ?? <span className="ccr-st-none" title="This upload's file wasn't kept">Not kept</span>}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : noUploads}
        </div>
      ) : null}

      {uploading ? <AmexUploadForm initialIssuer={bank} onDone={uploaded} onClose={() => setUploading(false)} onAssignCard={canCards ? (card) => (onAssignCard ? onAssignCard(card) : onOpenCards()) : undefined} /> : null}
    </div>
  );
}

/** The Status column: the Customers tab's dot and word, the stage's detail under it. */
function Stage({ stage }: { stage: LineStage }) {
  return (
    <span className="ccr-stage">
      <span className={`ccr-stage-l is-${stage.tone}`}><span className={`ccr-sdot is-${stage.tone}`} aria-hidden="true" />{stage.label}</span>
      {stage.detail ? <span className="ccr-stage-d" title={stage.detail}>{stage.detail}</span> : null}
    </span>
  );
}

/** Date · Cardholder & card · Merchant · Category · Amount · Status (owner's order, 2026-11-24). */
function Lines({ rows, isPhone, today, periodFrom }: { rows: StatementLine[]; isPhone: boolean; today: string;
  /** The statement's first day: lines dated before it come after one "Dated before Oct 30" band. */ periodFrom: string }) {
  // Lines Amex dated before the statement's first day but billed on it sit under one band (owner, 2026-12-11), not a chip on every row.
  const band = periodFrom ? <span className="ccr-st-band">Dated before {shortDay(periodFrom)} · billed on this statement</span> : null;
  const card = (l: StatementLine) => l.cardLabel || (l.digits ? `…${l.digits}` : 'no card');
  const bandAt = bandIndex(rows.map((l) => l.date), periodFrom);
  const amountClass = (l: StatementLine) => `ccr-amt${l.cents < 0 ? ' ccr-st-credit' : ''}`;
  if (isPhone) {
    // The phone's list (owner's design, 2026-11-26): a heading per day, each line the cardholder and card ID, the merchant,
    // the category, and on the right the amount and the stage as coloured words. Lines carry no row colour.
    return (
      <div className="ccr-pdays">
        {groupByDay(rows, today).map((g, gi, groups) => (
          <section key={g.day} className="ccr-pday" aria-label={g.heading}>
            {gi === bandIndex(groups.map((x) => x.day), periodFrom) ? <div className="ccr-st-bandrow">{band}</div> : null}
            <h2 className="ccr-day"><span>{g.heading}</span><span className="ccr-day-total">{formatMoney(g.cents)}</span></h2>
            <div className="ccr-pbox">
              {g.rows.map((l) => {
                const stage = stageOf(l);
                const cat = categoryParts(l.amexCategory);
                return (
                  <div key={l.reference} className="ccr-pr is-static">
                    <span className="ccr-pr-main">
                      <span className="ccr-pr-l1"><b>{holderOfLine(l) || 'No cardholder'}</b><span className="ccr-pr-id">{card(l)}</span></span>
                      <span className="ccr-pr-m">{l.description}</span>
                      <span className="ccr-pr-l3">{cat.main ? <span className="ccr-tag">{cat.main}</span> : null}</span>
                    </span>
                    <span className="ccr-pr-r">
                      <span className={amountClass(l)}>{formatMoney(l.cents)}</span>
                      <span className={`ccr-pr-st is-${stage.tone}`}>{stage.label}</span>
                      {stage.detail ? <span className="ccr-pr-d" title={stage.detail}>{stage.detail}</span> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    );
  }
  return (
    <div className="ccr-table-wrap">
      <table className="ccr-table ccr-st-lines">
        <thead>
          <tr><th>Date</th><th>Cardholder &amp; card</th><th>Merchant</th><th className="ccr-col-wide">Category</th><th className="ccr-num">Amount</th><th>Status</th></tr>
        </thead>
        <tbody>
          {rows.map((l, i) => {
            const who = holderOfLine(l);
            const cat = categoryParts(l.amexCategory);
            return (
              <Fragment key={l.reference}>
              {i === bandAt ? <tr className="ccr-st-bandrow"><td colSpan={6}>{band}</td></tr> : null}
              <tr>
                <td className="ccr-st-date">{usDate(l.date)}</td>
                <td>
                  <div className="ccr-st-who"><span className="ccr-av" aria-hidden="true">{(who[0] || '?').toUpperCase()}</span><span className="ccr-st-name">{who || 'No cardholder'}</span></div>
                  <div className="ccr-st-card">{l.branch ? <span className={`ccr-branch ${branchClass(l.branch)}`}>{l.branch}</span> : null}<span>{card(l)}</span></div>
                </td>
                <td><div className="ccr-st-m">{l.description}</div>{l.cityState ? <div className="ccr-st-sub">{l.cityState}</div> : null}</td>
                <td className="ccr-col-wide"><div>{cat.main}</div>{cat.sub ? <div className="ccr-st-sub">{cat.sub}</div> : null}</td>
                <td className={`ccr-num ${amountClass(l)}`}>{formatMoney(l.cents)}</td>
                <td><Stage stage={stageOf(l)} /></td>
              </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
