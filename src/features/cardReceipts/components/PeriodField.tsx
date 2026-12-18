import { useCallback, useEffect, useRef, useState } from 'react';
import { DatePicker, MonthPicker } from '../../../components/shared/calendar/Calendar';
import { statementMonthLabel } from '../../../utils/statementMonth';
import { NOT_ON_STATEMENT, bankName, type StatementScope } from '../../../utils/statementScope';
import { loadStatementChoices, type StatementChoice } from '../statements/statementsApi';
import { shiftDay } from '../../../components/shared/calendar/calendarDates';
import { MAX_RANGE_DAYS, monthOf, shiftMonth } from '../../../utils/cardReceipts';
import { useRefreshOnReturn } from '../useRefreshOnReturn';

export type Range = { from: string; to: string };

/**
 * The Expenses period, one field in the Filters panel (2026-11-25, owner: "show custom button inside the dropdown so
 * that we don't consume a lot of space"). The field is the shared month calendar (the picked month checked, nothing
 * after this month) and its footer has a **Custom range** button; that swaps the field for From / To (the shared day
 * calendar, at most a year, both ends included), which change nothing until Apply, like the dashboard's custom
 * filter. The month field is not shown beside them; "Pick a month" in the label row goes back.
 *
 * **Statement month…** (2026-12-11, Accounting / Admin with the Amex check; claude.ai artifact "Statement month filter", owner:
 * "keep it inside our before calendar") is a second footer button that swaps the field the same way for a list of statements — only
 * the months that have an upload, newest first, with their line counts — plus "Not on a statement yet". **No bank is asked for**
 * (owner, 2026-12-18: "I will select the statement month and we have the Card filter to show all banks or one"): a month lists both
 * banks' statements and a pick shows the receipts either bank's statement of that month answers, whatever their own day
 * (src/utils/statementScope.ts); the Card filter below narrows it to one bank.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}`;
/** "Oct 30 – Nov 27" */
export const periodWords = (from: string | null, to: string | null) => (from && to ? `${dayWords(from)} – ${dayWords(to)}` : '');

/** A month's sub-lines: one per bank that has a statement ("Amex · Oct 30 – Nov 27"), or just the days when the answer names no banks. */
const bankLines = (c: StatementChoice): string[] => {
  const banks = c.banks ?? [];
  if (!banks.length) return periodWords(c.from, c.to) ? [periodWords(c.from, c.to)] : [];
  return banks.map((b) => [bankName(b.issuer), periodWords(b.from, b.to)].filter(Boolean).join(' · '));
};

export default function PeriodField({ month, range, today, onMonth, onRange, canStatements = false, statement = null, onStatement, statementOnly = false }: {
  month: string; range: Range | null; today: string;
  onMonth: (m: string) => void; onRange: (r: Range | null) => void;
  /** Waiting for me has no period (it is every month): the field only narrows it to a statement. */
  statementOnly?: boolean;
  /** Holds the Amex check: the calendar offers "Statement month…". */
  canStatements?: boolean; statement?: StatementScope | null; onStatement?: (s: StatementScope | null) => void;
}) {
  // Custom chosen in the calendar but not applied yet; a range set anywhere else wins.
  const [pending, setPending] = useState(false);
  // Statement month chosen in the calendar but nothing picked yet; a statement set anywhere else wins.
  const [pendingStatement, setPendingStatement] = useState(false);
  const stmt = canStatements && (pendingStatement || Boolean(statement));
  const custom = !stmt && (pending || Boolean(range));
  const [choices, setChoices] = useState<{ months: StatementChoice[]; none: number } | null>(null);
  const [choiceError, setChoiceError] = useState('');
  // The list is read when the statement mode opens and again when the person comes back to the tab (2026-12-18: a statement
  // uploaded meanwhile didn't show). A failed re-read keeps the list that is on screen and says nothing.
  const live = useRef(true);
  const readChoices = useCallback((background: boolean) => {
    if (!background) setChoiceError('');
    loadStatementChoices()
      .then((r) => { if (live.current) { setChoices({ months: r.months, none: r.notOnStatement }); setChoiceError(''); } })
      .catch((e: Error) => { if (live.current && !background) setChoiceError(e.message || 'Couldn’t list the statements.'); });
  }, []);
  useEffect(() => {
    if (!stmt) return undefined;
    live.current = true;
    readChoices(false);
    return () => { live.current = false; };
  }, [stmt, readChoices]);
  useRefreshOnReturn(() => readChoices(true), stmt);
  const shown = choices;
  // Opens on the month that was showing, never past today.
  const startFrom = range?.from ?? `${month}-01`;
  const startTo = range?.to ?? ((): string => { const last = shiftDay(`${shiftMonth(month, 1)}-01`, -1); return today && last > today ? today : last; })();
  const [a, setA] = useState(startFrom);
  const [b, setB] = useState(startTo);
  useEffect(() => { setA(startFrom); setB(startTo); }, [startFrom, startTo]);
  useEffect(() => { if (range) setPending(false); }, [range]);
  useEffect(() => { if (statement) setPendingStatement(false); }, [statement]);

  const span = MAX_RANGE_DAYS - 1;
  const setFrom = (from: string) => { setA(from); if (from && b && b < from) setB(from); else if (from && b && b > shiftDay(from, span)) setB(shiftDay(from, span)); };
  const setTo = (to: string) => { setB(to); if (to && a && a > to) setA(to); else if (to && a && a < shiftDay(to, -span)) setA(shiftDay(to, -span)); };

  const label = statementOnly ? 'Statement month' : stmt ? 'Period · Statement month' : custom ? 'Period · Custom range' : 'Period';
  const goBack = () => {
    setPending(false); setPendingStatement(false);
    if (statement) onStatement?.(null);
    else if (range) onMonth(monthOf(range.to));
  };
  const picked = (m: string) => Boolean(statement && statement.month === m);
  const choose = (m: string) => onStatement?.({ issuer: '', month: m });

  return (
    <div className="lf-group ccr-period">
      <div className="ccr-period-head">
        <label className="lf-group-label" htmlFor={stmt ? 'ccr-stmt-list' : custom ? 'ccr-range-from' : 'ccr-f-month'}>{label}</label>
        {/* While a custom range or a statement is open the month field is gone; this goes back to a month. */}
        {custom || stmt ? <button type="button" className="ccr-period-back" onClick={goBack}>{statementOnly ? 'All months' : 'Pick a month'}</button> : null}
      </div>
      {stmt ? (
        <div className="ccr-period-stmt">
          <div className="ccr-stmt-list" role="radiogroup" aria-label="Statements" id="ccr-stmt-list">
            {choiceError ? <div className="ccr-stmt-note is-error" role="alert">{choiceError}</div> : null}
            {!shown && !choiceError ? <div className="ccr-stmt-note">Loading the statements…</div> : null}
            {shown && !shown.months.length ? (
              <div className="ccr-stmt-note">No statement uploaded yet. Upload one in Statements.</div>
            ) : null}
            {shown?.months.map((c) => (
              <button key={c.month} type="button" role="radio" aria-checked={picked(c.month)} className={`ccr-stmt-row${picked(c.month) ? ' is-on' : ''}`} onClick={() => choose(c.month)}>
                <span className="ccr-stmt-main"><b>{statementMonthLabel(c.month)}</b>{bankLines(c).map((t) => <span key={t}>{t}</span>)}</span>
                <span className="ccr-stmt-n">{c.lines.toLocaleString()} lines</span>
              </button>
            ))}
            {shown ? (
              <button type="button" role="radio" aria-checked={picked(NOT_ON_STATEMENT)} className={`ccr-stmt-row is-none${picked(NOT_ON_STATEMENT) ? ' is-on' : ''}`} onClick={() => choose(NOT_ON_STATEMENT)}>
                <span className="ccr-stmt-main"><b>Not on a statement yet</b><span>Receipts no Amex or Encore line answers</span></span>
                <span className="ccr-stmt-n">{shown.none.toLocaleString()} {shown.none === 1 ? 'receipt' : 'receipts'}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : custom ? (
        <div className="ccr-period-custom">
          <div className="ccr-period-days">
            <DatePicker id="ccr-range-from" ariaLabel="From" placeholder="From" value={a} max={today || b || undefined} today={today} onChange={setFrom} sheetTitle="From" />
            <DatePicker id="ccr-range-to" ariaLabel="To" placeholder="To" value={b} min={a || undefined} max={today || undefined} today={today} onChange={setTo} sheetTitle="To" />
          </div>
          <button type="button" className="ccr-period-apply" disabled={!a || !b} onClick={() => onRange({ from: a, to: b })}>Apply</button>
        </div>
      ) : statementOnly ? (
        <button type="button" className="ccr-period-open" onClick={() => setPendingStatement(true)}>All months · narrow to a statement…</button>
      ) : (
        <MonthPicker
          id="ccr-f-month" ariaLabel="Period" value={month} max={today || undefined} today={today}
          onChange={(m) => { setPending(false); onMonth(m); }} sheetTitle="Period"
          extra={[
            { label: 'Custom range…', onClick: () => setPending(true) },
            ...(canStatements && onStatement ? [{ label: 'Statement month…', onClick: () => setPendingStatement(true) }] : [])
          ]}
        />
      )}
    </div>
  );
}
