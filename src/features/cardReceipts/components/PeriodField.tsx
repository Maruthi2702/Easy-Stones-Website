import { useEffect, useState } from 'react';
import { DatePicker, MonthPicker } from '../../../components/shared/calendar/Calendar';
import { SegmentedToggle } from '../../../components/shared/form/FormControls';
import { statementMonthLabel } from '../../../utils/statementMonth';
import { NOT_ON_STATEMENT, bankName, type ScopeBank, type StatementScope } from '../../../utils/statementScope';
import { loadStatementChoices, type StatementChoice } from '../statements/statementsApi';
import { shiftDay } from '../../../components/shared/calendar/calendarDates';
import { MAX_RANGE_DAYS, monthOf, shiftMonth } from '../../../utils/cardReceipts';

export type Range = { from: string; to: string };

/**
 * The Expenses period, one field in the Filters panel (2026-11-25, owner: "show custom button inside the dropdown so
 * that we don't consume a lot of space"). The field is the shared month calendar (the picked month checked, nothing
 * after this month) and its footer has a **Custom range** button; that swaps the field for From / To (the shared day
 * calendar, at most a year, both ends included), which change nothing until Apply, like the dashboard's custom
 * filter. The month field is not shown beside them; "Pick a month" in the label row goes back.
 *
 * **Statement month…** (2026-12-11, Accounting / Admin with the Amex check; claude.ai artifact "Statement month filter", owner:
 * "keep it inside our before calendar") is a second footer button that swaps the field the same way for one bank (Amex | Encore)
 * and a list of its statements — only the months that have an upload, newest first, with their line counts — plus "Not on a
 * statement yet". A pick shows the receipts that bank's statement answers, whatever their own day (src/utils/statementScope.ts).
 */
const BANK_KEY = 'ccr-statements-bank';
const savedBank = (): ScopeBank => { try { return localStorage.getItem(BANK_KEY) === 'encore' ? 'encore' : 'amex'; } catch { return 'amex'; } };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}`;
/** "Oct 30 – Nov 27" */
export const periodWords = (from: string | null, to: string | null) => (from && to ? `${dayWords(from)} – ${dayWords(to)}` : '');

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
  const [bank, setBank] = useState<ScopeBank>(statement?.issuer ?? savedBank());
  useEffect(() => { if (statement) setBank(statement.issuer); }, [statement]);
  const [choices, setChoices] = useState<{ bank: ScopeBank; months: StatementChoice[]; none: number } | null>(null);
  const [choiceError, setChoiceError] = useState('');
  useEffect(() => {
    if (!stmt) return undefined;
    let live = true;
    setChoiceError('');
    loadStatementChoices(bank)
      .then((r) => { if (live) setChoices({ bank, months: r.months, none: r.notOnStatement }); })
      .catch((e: Error) => { if (live) setChoiceError(e.message || 'Couldn’t list the statements.'); });
    return () => { live = false; };
  }, [stmt, bank]);
  const pickBank = (b: string) => {
    const next: ScopeBank = b === 'encore' ? 'encore' : 'amex';
    setBank(next);
    try { localStorage.setItem(BANK_KEY, next); } catch { /* remembering is a convenience */ }
    // A statement already picked moves to the other bank's newest statement (or stays unpicked until one is chosen).
    if (statement) onStatement?.(null);
    setPendingStatement(true);
  };
  const shown = choices && choices.bank === bank ? choices : null;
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
  const picked = (m: string) => Boolean(statement && statement.issuer === bank && statement.month === m);
  const choose = (m: string) => onStatement?.({ issuer: bank, month: m });

  return (
    <div className="lf-group ccr-period">
      <div className="ccr-period-head">
        <label className="lf-group-label" htmlFor={stmt ? 'ccr-stmt-bank' : custom ? 'ccr-range-from' : 'ccr-f-month'}>{label}</label>
        {/* While a custom range or a statement is open the month field is gone; this goes back to a month. */}
        {custom || stmt ? <button type="button" className="ccr-period-back" onClick={goBack}>{statementOnly ? 'All months' : 'Pick a month'}</button> : null}
      </div>
      {stmt ? (
        <div className="ccr-period-stmt">
          <SegmentedToggle<string> label="Bank" value={bank} onChange={pickBank}
            options={[{ value: 'amex', label: 'Amex' }, { value: 'encore', label: 'Encore' }]} />
          <div className="ccr-stmt-list" role="radiogroup" aria-label={`${bankName(bank)} statements`} id="ccr-stmt-bank">
            {choiceError ? <div className="ccr-stmt-note is-error" role="alert">{choiceError}</div> : null}
            {!shown && !choiceError ? <div className="ccr-stmt-note">Loading the statements…</div> : null}
            {shown && !shown.months.length ? (
              <div className="ccr-stmt-note">No {bankName(bank)} statement uploaded yet. Upload one in Statements.</div>
            ) : null}
            {shown?.months.map((c) => (
              <button key={c.month} type="button" role="radio" aria-checked={picked(c.month)} className={`ccr-stmt-row${picked(c.month) ? ' is-on' : ''}`} onClick={() => choose(c.month)}>
                <span className="ccr-stmt-main"><b>{statementMonthLabel(c.month)}</b>{periodWords(c.from, c.to) ? <span>{periodWords(c.from, c.to)}</span> : null}</span>
                <span className="ccr-stmt-n">{c.lines.toLocaleString()} lines</span>
              </button>
            ))}
            {shown ? (
              <button type="button" role="radio" aria-checked={picked(NOT_ON_STATEMENT)} className={`ccr-stmt-row is-none${picked(NOT_ON_STATEMENT) ? ' is-on' : ''}`} onClick={() => choose(NOT_ON_STATEMENT)}>
                <span className="ccr-stmt-main"><b>Not on a statement yet</b><span>Receipts no {bankName(bank)} line answers</span></span>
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
