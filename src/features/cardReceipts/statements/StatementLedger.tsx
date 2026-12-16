import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, ChevronUp, Download, TriangleAlert } from 'lucide-react';
import { formatMoney } from '../../../utils/cardReceipts';
import type { BreakdownRow } from '../../../utils/statementMonth';
import type { ledgerOf } from './statementsView';

const FOLD_KEY = 'ccr-statements-ledger';
/** The phone's ledger starts folded and stays as the person left it (owner, 2026-12-11). */
const savedOpen = () => { try { return window.localStorage.getItem(FOLD_KEY) === 'open'; } catch { return false; } };

type Props = {
  ledger: ReturnType<typeof ledgerOf>;
  /** "Last uploaded Dec 11 by Karunakar". */
  uploaded: string;
  /** Whether the lines add up to the bank's own summary (null when the file had none). */
  match: { ok: boolean; /** Not an exact match, but adjustment credits the bank's total leaves out explain all of the gap. */ adjusted?: boolean; text: string; title: string; /** Amex's summary row by row; the pill opens it. Absent for Encore's cycle badge. */ breakdown?: { bank: string; rows: BreakdownRow[]; source: string; adjustments?: { description: string; cents: number; day?: string }[] } } | null;
  missing: { count: number; cents: number } | null;
  onShowMissing: () => void;
  /** The Download button, only for someone who may export. */
  download: { label: string; busy: boolean; onClick: () => void } | null;
  isPhone: boolean;
  lines: number;
};

/**
 * The statement's figures as a ledger (owner's pick, option B of the claude.ai artifact "Statements by statement month",
 * https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy, 2026-12-11): Charges, + Interest, Total, then Refunds & credits and Card
 * payments, laid out like the bank's own summary page so accounting can check it line by line. Beside it (above it on a
 * narrow card) the upload line, whether it matches the bank's summary, the receipts still missing and Download. On a phone it
 * opens folded to the Total and the missing pill, and "Show ledger" opens the rest; the choice is remembered on the device.
 */
export default function StatementLedger({ ledger, uploaded, match, missing, onShowMissing, download, isPhone, lines }: Props) {
  const [open, setOpen] = useState(savedOpen);
  const [showWhy, setShowWhy] = useState(false);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { window.localStorage.setItem(FOLD_KEY, next ? 'open' : 'folded'); } catch { /* remembering is a convenience */ }
  };
  const n = (x: number) => x.toLocaleString();
  const rows = (
    <dl className="ccr-stl-rows">
      <div><dt>Charges · {n(ledger.charges.count)}</dt><dd>{formatMoney(ledger.charges.cents)}</dd></div>
      {ledger.interest.count ? <div><dt>+ Interest · {n(ledger.interest.count)}</dt><dd>{formatMoney(ledger.interest.cents)}</dd></div> : null}
      <div className="is-total"><dt>{isPhone ? '= Total' : 'Total'} · {n(ledger.total.count)}</dt><dd>{formatMoney(ledger.total.cents)}</dd></div>
      <div className="is-gap"><dt>Refunds &amp; credits · {n(ledger.credits.count)}</dt><dd>{formatMoney(ledger.credits.cents)}</dd></div>
      <div className="is-muted"><dt>Card payments · {n(ledger.payments.count)}<small>Not in the P&amp;L</small></dt><dd>{formatMoney(ledger.payments.cents)}</dd></div>
    </dl>
  );
  const tone = match ? (match.ok ? ' is-ok' : match.adjusted ? ' is-adj' : ' is-off') : '';
  const pillBody = match ? <>{match.ok || match.adjusted ? <Check size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}{match.text}</> : null;
  const matchPill = match ? (match.breakdown ? (
    <button type="button" className={`ccr-st-match ccr-st-match-btn${tone}`} aria-expanded={showWhy} aria-controls="ccr-st-why" onClick={() => setShowWhy((v) => !v)} title={showWhy ? 'Hide the figures' : 'See the figures'}>
      {pillBody}<ChevronDown size={14} className="ccr-st-match-chev" aria-hidden="true" />
    </button>
  ) : (
    <span className={`ccr-st-match${tone}`} title={match.title}>{pillBody}</span>
  )) : null;
  const why = match?.breakdown && showWhy ? (
    <div className="ccr-st-why" id="ccr-st-why" role="region" aria-label={`${match.breakdown.bank}’s summary against the lines`}>
      <table>
        <thead><tr><th scope="col"><span className="ccr-sr">Figure</span></th><th scope="col">Lines</th><th scope="col">{match.breakdown.bank}</th><th scope="col">Difference</th></tr></thead>
        <tbody>
          {match.breakdown.rows.map((r) => (
            <tr key={r.key} className={`${r.ok ? '' : r.decides && !match.adjusted ? 'is-off' : r.decides ? 'is-adj' : 'is-soft'}${r.decides ? ' is-rule' : ''}`}>
              <th scope="row">{r.label}</th>
              <td>{formatMoney(r.lines)}</td>
              <td>{formatMoney(r.bank)}</td>
              <td>{r.ok ? '—' : `${r.diff > 0 ? '+' : ''}${formatMoney(r.diff)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{match.ok ? 'Both checked rows agree.' : match.adjusted ? 'Payments & credits is off only by the adjustments below, which the bank’s total leaves out although its file lists them. Difference = lines − the bank’s figure.' : 'The check fails when Charges + interest or Payments & credits differ. Difference = lines − the bank’s figure.'}</p>
      {match.breakdown.adjustments?.length && match.adjusted ? (
        <ul className="ccr-st-why-adj" aria-label="Adjustments the bank's total leaves out">
          {match.breakdown.adjustments.map((a, i) => <li key={i}><span>{a.day ? `${a.day.slice(5, 7)}-${a.day.slice(8, 10)}-${a.day.slice(0, 4)} · ` : ''}{a.description}</span><b>{formatMoney(a.cents)}</b></li>)}
        </ul>
      ) : null}
      {match.breakdown.source ? <p>{match.breakdown.source}</p> : null}
    </div>
  ) : null;
  const missPill = missing ? (missing.count ? (
    <button type="button" className="ccr-stl-miss" onClick={onShowMissing} title={`Show the ${missing.count.toLocaleString()} receipts still missing`}>
      <span className="ccr-stl-dot" aria-hidden="true" />{missing.count.toLocaleString()} receipts missing · {formatMoney(missing.cents)}<ChevronRight size={16} aria-hidden="true" />
    </button>
  ) : <span className="ccr-stl-none">No receipts missing</span>) : null;
  const dl = download ? (
    <button type="button" className="ccr-btn ccr-stl-dl" onClick={download.onClick} disabled={download.busy}><Download size={16} aria-hidden="true" /> {download.label}</button>
  ) : null;
  const up = uploaded ? <span className="ccr-stl-up">{uploaded}</span> : null;

  if (isPhone) {
    return (
      <section className="ccr-stl is-phone" aria-label="Statement summary">
        <div className="ccr-stl-ptop"><span>Statement total · {n(lines)} {lines === 1 ? 'line' : 'lines'}</span>{matchPill}</div>
        {why}
        <b className="ccr-stl-big">{formatMoney(ledger.total.cents)}</b>
        {open ? <>{rows}{up}</> : null}
        {missPill}
        {open ? dl : null}
        <button type="button" className="ccr-stl-tog" aria-expanded={open} onClick={toggle}>
          <span>{open ? 'Hide ledger' : 'Show ledger'}</span>{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      </section>
    );
  }
  return (
    <div className="ccr-stl-wrap">
      <section className="ccr-stl" aria-label="Statement summary">
        <div className="ccr-stl-side">{up}{matchPill}{why}{missPill}{dl}</div>
        {rows}
      </section>
    </div>
  );
}
