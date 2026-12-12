import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, ChevronUp, Download, TriangleAlert } from 'lucide-react';
import { formatMoney } from '../../../utils/cardReceipts';
import type { ledgerOf } from './statementsView';

const FOLD_KEY = 'ccr-statements-ledger';
/** The phone's ledger starts folded and stays as the person left it (owner, 2026-12-11). */
const savedOpen = () => { try { return window.localStorage.getItem(FOLD_KEY) === 'open'; } catch { return false; } };

type Props = {
  ledger: ReturnType<typeof ledgerOf>;
  /** "Last uploaded Dec 11 by Karunakar". */
  uploaded: string;
  /** Whether the lines add up to the bank's own summary (null when the file had none). */
  match: { ok: boolean; text: string; title: string } | null;
  missing: { count: number; cents: number } | null;
  /** Receipts still missing on other statement months, a quiet line under the pill. */
  elsewhere?: { count: number; cents: number } | null;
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
export default function StatementLedger({ ledger, uploaded, match, missing, elsewhere, onShowMissing, download, isPhone, lines }: Props) {
  const [open, setOpen] = useState(savedOpen);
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
  const matchPill = match ? (
    <span className={`ccr-st-match${match.ok ? ' is-ok' : ' is-off'}`} title={match.title}>{match.ok ? <Check size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}{match.text}</span>
  ) : null;
  const missPill = missing ? (missing.count ? (
    <button type="button" className="ccr-stl-miss" onClick={onShowMissing} title={`Show the ${missing.count.toLocaleString()} receipts still missing`}>
      <span className="ccr-stl-dot" aria-hidden="true" />{missing.count.toLocaleString()} receipts missing · {formatMoney(missing.cents)}<ChevronRight size={16} aria-hidden="true" />
    </button>
  ) : <span className="ccr-stl-none">No receipts missing</span>) : null;
  const elsewhereLine = elsewhere ? (
    <span className="ccr-stl-else">+ {elsewhere.count.toLocaleString()} more on other statement months · {formatMoney(elsewhere.cents)}</span>
  ) : null;
  const dl = download ? (
    <button type="button" className="ccr-btn ccr-stl-dl" onClick={download.onClick} disabled={download.busy}><Download size={16} aria-hidden="true" /> {download.label}</button>
  ) : null;
  const up = uploaded ? <span className="ccr-stl-up">{uploaded}</span> : null;

  if (isPhone) {
    return (
      <section className="ccr-stl is-phone" aria-label="Statement summary">
        <div className="ccr-stl-ptop"><span>Statement total · {n(lines)} {lines === 1 ? 'line' : 'lines'}</span>{matchPill}</div>
        <b className="ccr-stl-big">{formatMoney(ledger.total.cents)}</b>
        {open ? <>{rows}{up}</> : null}
        {missPill}{elsewhereLine}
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
        <div className="ccr-stl-side">{up}{matchPill}{missPill}{elsewhereLine}{dl}</div>
        {rows}
      </section>
    </div>
  );
}
