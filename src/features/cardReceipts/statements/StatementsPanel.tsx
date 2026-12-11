import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Upload } from 'lucide-react';
import RowMenu from '../../../components/shared/RowMenu';
import DashboardSearch from '../../../components/shared/DashboardSearch';
import Pagination from '../../../components/shared/Pagination';
import { usePagination } from '../../../components/shared/paginationConfig';
import { formatMoney, monthLabel, usDate } from '../../../utils/cardReceipts';
import { History } from 'lucide-react';
import { groupByDay } from '../phoneList';
import { LINE_STATUSES, lineStatusLabel, type Issuer, type LineStatus } from '../../../utils/amexStatement';
import type { LineStage } from '../../../utils/statementStage';
import { checkAgainstSummary, statementMonthLabel, statementTotals, type BankSummary } from '../../../utils/statementMonth';
import { writeStatementExcel } from './statementExcel';
import * as api from './statementsApi';
import {
  BANK_KEYS, BANK_NAMES, branchClass, categoryParts, holderOfLine, linesOfBank, periodLabel, shortDay, statementPeriodOf, statusWord, unsetCardsNote, visibleLines
} from './statementsView';
import AmexUploadForm from './AmexUploadForm';
import UnknownCards from './UnknownCards';
import FilterMenu from '../components/FilterMenu';
import LocationFilter from '../../../components/shared/LocationFilter';
import { FormPicker, FormSearchPicker, SegmentedToggle } from '../../../components/shared/form/FormControls';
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
export default function StatementsPanel({ month, today = '', isPhone, canCards, canExport = false, onOpenCards, onSaved, headSlot = null, tabSlot = null, onCount, onPeriod }: {
  month: string; /** The branch's today, for the phone's day headings. */ today?: string; isPhone: boolean; canCards: boolean; onOpenCards: () => void; onSaved: (text: string) => void;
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
}) {
  const [view, setView] = useState<StatementsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bank, setBank] = useState<Issuer>(savedBank);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<LineStatus | 'all'>('all');
  const [holder, setHolder] = useState('');
  const [uploading, setUploading] = useState(false);
  const pager = usePagination();

  // Review 2026-11-30: only the newest request may show its answer — a slow October reply must not replace November's.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    try {
      const next = await api.loadStatements(month);
      if (mine !== latest.current) return;
      setView(next); setError('');
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [month]);
  useEffect(() => { load(); }, [load]);
  const { resetPage } = pager;
  useEffect(() => { resetPage(); }, [month, bank, search, status, holder, resetPage]);

  const pickBank = (b: string) => {
    const next: Issuer = b === 'encore' ? 'encore' : 'amex';
    setBank(next); setStatus('all'); setHolder('');
    try { window.localStorage.setItem(BANK_KEY, next); } catch { /* remembering is a convenience */ }
  };

  const bankLines = useMemo(() => linesOfBank(view?.lines || [], bank), [view?.lines, bank]);
  const { base, rows, counts, holders } = useMemo(() => visibleLines(bankLines, { search, status, holder }), [bankLines, search, status, holder]);
  useEffect(() => { onCount?.(view ? bankLines.length : null); }, [onCount, view, bankLines.length]);
  useEffect(() => () => onCount?.(null), [onCount]);
  const paged = rows.slice((pager.currentPage - 1) * pager.rowsPerPage, pager.currentPage * pager.rowsPerPage);
  const last = view?.imports.find((i) => i.issuer === bank);
  const allImports = useMemo(() => linesOfBank(view?.imports || [], bank), [view?.imports, bank]);
  const unsetOf = (b: Issuer) => (view?.unknownCards || []).filter((c) => c.issuer === b);
  const unset = unsetOf(bank);
  const missing = view?.missingByBank?.[bank];
  const name = BANK_NAMES[bank];

  // The statement month (2026-12-11, src/utils/statementMonth.ts): its uploads, its period, what it adds up to and the bank's own summary.
  const monthUploads = useMemo(() => linesOfBank(view?.monthImports || [], bank), [view?.monthImports, bank]);
  // The uploads log follows the month on screen (2026-12-11); "All months" is the whole log. An older server sends no month list, so it shows everything.
  const [uploadScope, setUploadScope] = useState<'month' | 'all'>('month');
  useEffect(() => { setUploadScope('month'); }, [month, bank]);
  const monthScoped = Boolean(view?.monthImports) && uploadScope === 'month';
  const bankImports = monthScoped ? monthUploads : allImports;
  const period = useMemo(() => statementPeriodOf(monthUploads), [monthUploads]);
  const totals = useMemo(() => statementTotals(bankLines), [bankLines]);
  const bankSummary: BankSummary | null = monthUploads.find((u) => u.summary?.bank)?.summary?.bank ?? null;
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
  const monthName = statementMonthLabel(month).split(' ')[0];
  const downloadLabel = downloading ? 'Preparing…' : `Download ${monthName} statement`;

  const uploaded = (r: UploadResult) => {
    setUploading(false);
    const made = r.check.created;
    onSaved(`Checked ${r.lines.toLocaleString()} lines${made ? ` · ${made} Missing receipt ${made === 1 ? 'row' : 'rows'} made` : ''}`);
    load();
  };

  const statusChoices = [{ value: 'all', label: 'All', count: base.length },
    ...LINE_STATUSES.filter((s) => counts[s.key].count || s.key === 'matched' || s.key === 'missing')
      .map((s) => ({ value: s.key, label: statusWord(s.key, s.label), count: counts[s.key].count, dot: DOT[s.key] }))];
  const holderChoices: { value: string; label: string; count?: number }[] = [{ value: '', label: 'Everyone' }, ...holders.map((h) => ({ value: h.name, label: h.name, count: h.count }))];
  const bankChoices = BANK_KEYS.map((b) => ({ value: b, label: BANK_NAMES[b], count: linesOfBank(view?.lines || [], b).length }));

  const filters = (
    <>
      <FilterMenu label="Bank" value={bank} choices={bankChoices} onChange={pickBank} />
      <FilterMenu label="Status" value={status} clearTo="all" choices={statusChoices} onChange={(v) => setStatus(v as LineStatus | 'all')} />
      <FilterMenu label="Cardholder" value={holder} clearTo="" choices={holderChoices} onChange={setHolder} searchable={holders.length > 8} align="right" />
    </>
  );
  // Phone: one round Filters icon beside Upload opens a sheet with the same three choices (owner, 2026-12-09, canvas
  // comment: icon beside the ⋯ menu on every phone screen). Bank always has a pick, so Clear all leaves it alone.
  const phoneFilter = (
    <LocationFilter
      options={[]} value="" onChange={() => {}} wide phoneSheet
      active={status !== 'all' || Boolean(holder)}
      activeCount={(status !== 'all' ? 1 : 0) + (holder ? 1 : 0)}
      onClear={() => { setStatus('all'); setHolder(''); }}
      doneLabel={rows.length ? `Show ${rows.length.toLocaleString()} line${rows.length === 1 ? '' : 's'}` : 'No lines match'}
    >
      <div className="fm-tokens ccr-fields">
        <div className="lf-group" role="group" aria-labelledby="ccr-s-bank">
          <span className="lf-group-label" id="ccr-s-bank">Bank</span>
          <SegmentedToggle<string> label="Bank" value={bank} onChange={pickBank}
            options={bankChoices.map((b) => ({ value: b.value, label: `${b.label} · ${b.count}` }))} />
        </div>
        <div className="lf-group">
          <label className="lf-group-label" htmlFor="ccr-s-status">Status</label>
          <FormPicker id="ccr-s-status" value={status} onChange={(v) => setStatus(v as LineStatus | 'all')}
            options={statusChoices.map((c) => ({ value: c.value, label: `${c.label} · ${c.count}` }))} sheetTitle="Status" keepInForm />
        </div>
        <div className="lf-group">
          <label className="lf-group-label" htmlFor="ccr-s-holder">Cardholder</label>
          {holders.length > 8 ? (
            <FormSearchPicker id="ccr-s-holder" value={holder} onChange={setHolder}
              options={holderChoices.map((c) => ({ value: c.value, label: c.count != null ? `${c.label} · ${c.count}` : c.label }))}
              searchPlaceholder="Search people" sheetTitle="Cardholder" maxResults={200} keepInForm />
          ) : (
            <FormPicker id="ccr-s-holder" value={holder} onChange={setHolder}
              options={holderChoices.map((c) => ({ value: c.value, label: c.count != null ? `${c.label} · ${c.count}` : c.label }))}
              sheetTitle="Cardholder" keepInForm />
          )}
        </div>
      </div>
    </LocationFilter>
  );
  // Phone: the round ⋯ holds the statement's download (canvas board "Statements on a phone").
  const phoneMore = canExport && bankLines.length ? (
    <div className="ccr-more-sq"><RowMenu label="More" items={[{ key: 'download', label: downloadLabel, icon: Download, accent: true, onClick: () => { if (!downloading) void download(); } }]} /></div>
  ) : null;
  const searchBox = (
    <DashboardSearch value={search} onChange={setSearch} label={`Search ${name} lines`} placeholder="Search merchant, cardholder, card"
      count={search ? `${base.length} of ${bankLines.length}` : null} />
  );
  const uploadButton = (
    <button type="button" className="ccr-btn gold" onClick={() => setUploading(true)} aria-label={isPhone ? `Upload ${name} statement` : undefined}>
      <Upload size={16} aria-hidden="true" />{isPhone ? null : ' Upload statement'}
    </button>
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
  const uploadsLine = monthUploads.length ? uploadsWords(monthUploads) : '';
  const summaryPill = summaryCheck ? (
    <span className={`ccr-st-match${summaryCheck.matches ? ' is-ok' : ' is-off'}`}
      title={summaryCheck.rows.map((r) => `${r.label}: the lines ${formatMoney(r.lines)}, ${name} says ${formatMoney(r.bank)}`).join('\n')}>
      {summaryCheck.matches ? `Matches ${name}’s summary` : `Doesn’t match ${name}’s summary`}
    </span>
  ) : null;
  // Desktop: the statement's own card — which statement, its uploads, the summary check, the download, and what it adds up to.
  const statementHead = bankLines.length ? (
    <div className="ccr-st-head">
      <div className="ccr-st-head-top">
        <div className="ccr-st-head-t">
          <b>{name} · {statementMonthLabel(month)} statement · {bankLines.length.toLocaleString()} {bankLines.length === 1 ? 'line' : 'lines'}</b>
          {uploadsLine ? <span>{uploadsLine}</span> : null}
        </div>
        <div className="ccr-st-head-acts">
          {summaryPill}
          {canExport && !isPhone ? <button type="button" className="ccr-btn" onClick={download} disabled={downloading}><Download size={16} aria-hidden="true" /> {downloadLabel}</button> : null}
        </div>
      </div>
      <Totals totals={totals} compact={isPhone} />
    </div>
  ) : null;

  const lastLine = (
    <div className="ccr-st-meta">
      {/* With a statement on screen its card names its uploads; the bank's last upload is shown only when this month has none. */}
      {uploadsLine ? null : <span>{last ? `Last ${name} upload ${usDate(String(last.at).slice(0, 10))}${last.byName ? ` by ${last.byName}` : ''}` : `No ${name} statement uploaded yet`}</span>}
      {last && !uploadsLine ? <span>{periodLabel(last.periodFrom, last.periodTo)} · {last.lines.toLocaleString()} lines, {last.added.toLocaleString()} new</span> : null}
      {missing ? (missing.count
        ? <span className="is-miss">{missing.count.toLocaleString()} receipts still missing · {formatMoney(missing.cents)}</span>
        : <span>No receipts missing</span>) : null}
    </div>
  );

  // Phone: the same facts as a card, with "Show them" turning the Status filter to the receipts still missing.
  const phoneMeta = (
    <div className="ccr-st-pmeta">
      {uploadsLine ? null : (
        <div className="ccr-st-meta">
          <span>{last ? `Last upload ${usDate(String(last.at).slice(0, 10))}${last.byName ? ` by ${last.byName}` : ''}` : `No ${name} statement uploaded yet`}</span>
          {last ? <span>{periodLabel(last.periodFrom, last.periodTo)} · {last.lines.toLocaleString()} lines, {last.added.toLocaleString()} new</span> : null}
        </div>
      )}
      {missing ? (
        <div className="ccr-st-split">
          <span className={missing.count ? 'is-miss' : ''}><b>{missing.count ? `${missing.count.toLocaleString()} receipts missing` : 'No receipts missing'}</b>{missing.count ? <small>{formatMoney(missing.cents)} on {name} this month</small> : null}</span>
          {missing.count ? <button type="button" className="ccr-btn" onClick={() => { setStatus('missing'); setHolder(''); }}>Show them</button> : null}
        </div>
      ) : null}
    </div>
  );

  // On a computer the search and Upload go into the page header and the dropdowns onto the tab row, as on the Customers tab.
  const portaled = !isPhone && headSlot && tabSlot;
  // On a phone only Upload goes up beside the title (a square gold button), so the three dropdowns share one row.
  const uploadUp = isPhone && Boolean(headSlot);

  return (
    <div className="ccr-st">
      {portaled ? <>{createPortal(<>{searchBox}{uploadButton}</>, headSlot)}{createPortal(filters, tabSlot)}</> : (
        <>
          {searchBox}
          {isPhone ? null : <div className="ccr-st-bar">{filters}<span className="ccr-st-bar-end">{uploadButton}</span></div>}
          {isPhone ? (uploadUp ? createPortal(<>{phoneFilter}{phoneMore}{uploadButton}</>, headSlot!) : <div className="ccr-st-bar">{phoneFilter}{phoneMore}{uploadButton}</div>) : null}
        </>
      )}

      {statementHead}
      {isPhone ? phoneMeta : lastLine}
      {error ? <div className="ccr-note is-error" role="alert">{error}</div> : null}
      {notice}

      <div className={`ccr-box${loading ? ' is-loading' : ''}${isPhone && rows.length ? ' is-flat' : ''}`} aria-busy={loading}>
        {rows.length ? <Lines rows={paged} isPhone={isPhone} today={today} periodFrom={period?.from || ''} /> : (
          <div className="ccr-empty">
            {loading ? <span>Loading…</span> : base.length || holder ? <><h3>Nothing matches</h3><span>Clear the search or the filters.</span></>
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
                <span>{periodLabel(i.periodFrom, i.periodTo)} · {i.lines.toLocaleString()} lines, {i.added ? `${i.added.toLocaleString()} new` : 'no new lines'} · {formatMoney(i.chargesCents)}</span>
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
                <thead><tr><th>Uploaded</th><th>Period</th>{monthScoped ? null : <th>Statement</th>}<th className="ccr-col-wide">File</th><th className="ccr-num">Lines</th><th className="ccr-num">New</th><th className="ccr-num">Charges</th><th>By</th></tr></thead>
                <tbody>
                  {bankImports.map((i) => (
                    <tr key={i.id} className={i.added ? '' : 'is-nochange'}>
                      <td>{usDate(String(i.at).slice(0, 10))}</td>
                      <td>{periodLabel(i.periodFrom, i.periodTo)}</td>
                      {monthScoped ? null : <td>{i.statementMonth ? statementMonthLabel(i.statementMonth) : ''}</td>}
                      <td className="ccr-col-wide ccr-st-file">{i.fileName}</td>
                      <td className="ccr-num">{i.lines.toLocaleString()}</td>
                      <td className="ccr-num">{i.added ? i.added.toLocaleString() : <span className="ccr-st-none">No new lines</span>}</td>
                      <td className="ccr-num">{formatMoney(i.chargesCents)}</td>
                      <td>{i.byName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : noUploads}
        </div>
      ) : null}

      {uploading ? <AmexUploadForm initialIssuer={bank} onDone={uploaded} onClose={() => setUploading(false)} /> : null}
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
  /** The statement's first day: a line dated before it is tagged "Before Oct 30" (Amex posted it in this period, 2026-12-11). */ periodFrom: string }) {
  const before = (day: string) => (periodFrom && day < periodFrom ? <span className="ccr-st-before">Before {shortDay(periodFrom)}</span> : null);
  const card = (l: StatementLine) => l.cardLabel || (l.digits ? `…${l.digits}` : 'no card');
  const amountClass = (l: StatementLine) => `ccr-amt${l.cents < 0 ? ' ccr-st-credit' : ''}`;
  if (isPhone) {
    // The phone's list (owner's design, 2026-11-26): a heading per day, each line the cardholder and card ID, the merchant,
    // the category, and on the right the amount and the stage as coloured words. Lines carry no row colour.
    return (
      <div className="ccr-pdays">
        {groupByDay(rows, today).map((g) => (
          <section key={g.day} className="ccr-pday" aria-label={g.heading}>
            <h2 className="ccr-day"><span>{g.heading}{before(g.day)}</span><span className="ccr-day-total">{formatMoney(g.cents)}</span></h2>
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
          {rows.map((l) => {
            const who = holderOfLine(l);
            const cat = categoryParts(l.amexCategory);
            return (
              <tr key={l.reference}>
                <td className="ccr-st-date">{usDate(l.date)}{before(l.date)}</td>
                <td>
                  <div className="ccr-st-who"><span className="ccr-av" aria-hidden="true">{(who[0] || '?').toUpperCase()}</span><span className="ccr-st-name">{who || 'No cardholder'}</span></div>
                  <div className="ccr-st-card">{l.branch ? <span className={`ccr-branch ${branchClass(l.branch)}`}>{l.branch}</span> : null}<span>{card(l)}</span></div>
                </td>
                <td><div className="ccr-st-m">{l.description}</div>{l.cityState ? <div className="ccr-st-sub">{l.cityState}</div> : null}</td>
                <td className="ccr-col-wide"><div>{cat.main}</div>{cat.sub ? <div className="ccr-st-sub">{cat.sub}</div> : null}</td>
                <td className={`ccr-num ${amountClass(l)}`}>{formatMoney(l.cents)}</td>
                <td><Stage stage={stageOf(l)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** "Uploaded Nov 28 by Karunakar (967 lines) · again Dec 11 (+4 new)": the statement's first upload, then the later ones. */
function uploadsWords(uploads: readonly StatementUpload[]) {
  const oldest = [...uploads].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const day = (u: StatementUpload) => shortDay(String(u.at).slice(0, 10));
  const [first, ...rest] = oldest;
  if (!first) return '';
  const later = rest.map((u) => `${day(u)}${u.added ? ` (+${u.added.toLocaleString()} new)` : ''}`);
  return `Uploaded ${day(first)}${first.byName ? ` by ${first.byName}` : ''} (${first.lines.toLocaleString()} lines)${later.length ? ` · again ${later.join(', ')}` : ''}`;
}

/** What the statement month adds up to: Charges · Interest · Refunds & credits · Card payments · For the P&L (owner's option 1, 2026-12-11). */
function Totals({ totals: t, compact }: { totals: ReturnType<typeof statementTotals>; compact: boolean }) {
  const tile = (label: string, x: { count: number; cents: number }, cls = '') => (
    <div className={`ccr-st-tile${cls}`}><span>{label} · {x.count.toLocaleString()}</span><b>{formatMoney(x.cents)}</b></div>
  );
  const pnl = tile(`For the P&L${compact ? '' : ' (expenses only)'}`, t.pnl, ' is-pnl');
  return (
    <div className="ccr-st-tiles">
      {compact ? pnl : null}
      {tile('Charges', t.charges)}
      {t.interest.count ? tile('Interest', t.interest) : null}
      {tile('Refunds & credits', t.credits)}
      {tile('Card payments', t.payments)}
      {compact ? null : pnl}
    </div>
  );
}
