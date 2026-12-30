import RowMenu from '../../../components/shared/RowMenu';
import type { RowMenuItem } from '../../../components/shared/RowMenu';
import { thumbUrl } from '../../../utils/receiptFile';
import { formatMoney, isBigReceipt, statusOf, usDate } from '../../../utils/cardReceipts';
import { limitLabel } from '../../../utils/secondApprovalLimit';
import { statementKindLabel } from '../../../utils/statementRows';
import { askAgeText } from '../../../utils/receiptApproval';
import { chargeChangeLine } from '../../../utils/chargeChange';
import { askIsOpen, categoryText, chipShort, chipText, chipsShown, firstName, isPdfUrl, statusLine } from '../cardReceiptsView';
import { branchClass } from '../statements/statementsView';
import PhoneRows, { type QuickActions } from './PhoneRows';
import type { Category, Expense } from '../types';

export function StatusChip({ status }: { status: string }) {
  const s = statusOf(status);
  return <span className={`ccr-chip is-${s?.colour || 'draft'}`}>{s?.label || status}</span>;
}

/** The approvals a receipt needs, as chips: "Accounting ✓ Maria" · "Manager or Admin — waiting". */
export function ApprovalChips({ e }: { e: Expense }) {
  const chips = chipsShown(e);
  if (!chips.length) return null;
  return (
    <span className="ccr-appr">
      {chips.map((c) => (
        <span key={c.key} className={`ccr-appr-chip${c.done ? ' is-done' : ''}`}>{chipText(c)}</span>
      ))}
    </span>
  );
}

/** The small picture of the receipt on a row: the photo, "PDF", a dashed box when it's lost or missing. */
export function Thumb({ e }: { e: Expense }) {
  if (e.receiptUrl) {
    return isPdfUrl(e.receiptUrl)
      ? <span className="ccr-thumb is-pdf" role="img" aria-label="PDF receipt">PDF</span>
      : <img className="ccr-thumb" src={thumbUrl(e.receiptUrl)} alt="" loading="lazy" decoding="async" fetchPriority="low" />;
  }
  return <span className={`ccr-thumb ${e.lostReason ? 'is-lost' : 'is-none'}`} role="img" aria-label={e.lostReason ? 'Lost receipt' : 'No receipt yet'} />;
}

/**
 * A row's background (2026-11-24; owner: only green): green = a line on the bank report answers it. That is a receipt
 * matched to its charge **and** a Missing receipt row, which is made from a report line (on the report by definition,
 * only the receipt is still to come). A receipt not on a report yet, or not known, stays plain.
 */
const rowTone = (e: Expense) => (e.onStatement === true ? 'is-ok' : '');
const toneTitle = (e: Expense) => (rowTone(e) ? (e.status === 'missing' ? 'On the bank report, receipt still to upload' : 'Matched with a line on the statement') : undefined);

const Tags = ({ e }: { e: Expense }) => (
  <>
    {e.lostReason ? <span className="ccr-tag">Lost receipt</span> : null}
    {e.chargeChange && !e.voided ? <span className="ccr-tag is-changed" title={chargeChangeLine(e.chargeChange, { date: e.date, cents: e.cents })}>Charge changed</span> : null}
    {e.noReceipt ? <span className="ccr-tag" title={e.noReceipt.detail ? `${e.noReceipt.label}: ${e.noReceipt.detail}` : e.noReceipt.label}>No receipt · {e.noReceipt.label}</span> : null}
    {e.recurring ? <span className="ccr-tag">Recurring</span> : null}
    {askIsOpen(e) ? <span className="ccr-tag is-ask">Asked {firstName(e.ask!.toName)}{askAgeText(e.ask!.at) ? ` · ${askAgeText(e.ask!.at)}` : ''}</span> : null}
  </>
);

/**
 * A table row's Status (2026-11-24, the Customers tab's look, as on Statements): a dot and the status word, then
 * a grey line — the approvals while it waits ("Accounting ✓ · Manager or Admin –", full words in its title) or
 * what's still owed — and its tags (Lost receipt, Recurring, Asked …).
 */
export function ExpenseStatus({ e, categories }: { e: Expense; categories: Category[] }) {
  const s = statusOf(e.status);
  const chips = e.status === 'waiting' ? chipsShown(e) : [];
  const detail = chips.length ? chips.map(chipText).join(' · ') : statusLine(e, categories);
  // Under 1024px the line is one line (CSS): the short approvals, or the words cut with …; the title has them whole.
  const short = chips.length ? chips.map(chipShort).join(' · ') : detail;
  return (
    <span className="ccr-stage">
      <span className="ccr-stage-l ccr-stage-l--tags"><span className="ccr-stage-w"><span className={`ccr-sdot is-${s?.colour || 'draft'}`} aria-hidden="true" />{s?.label || e.status}</span><Tags e={e} /></span>
      {detail ? <span className="ccr-stage-d" title={detail}><span className="ccr-stage-full">{detail}</span><span className="ccr-stage-short">{short}</span></span> : null}
    </span>
  );
}

/** Ticking receipts for Send reminder…: who may remind, what's ticked. */
export type ListSelection = {
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Every remindable row the filters show (not just this page) is ticked. */
  allShown: boolean;
  onToggleAll: () => void;
  /** Phone: the cards are in Select mode (a tap ticks instead of opening). */
  active: boolean;
  /** Which rows have a checkbox (can be reminded about, voided or deleted). */
  selectable: (e: Expense) => boolean;
  /** Phone: press and hold a row starts selecting, with that row ticked (there is no Select button). */
  onStart?: (id: string) => void;
};

export type ExpenseListProps = {
  rows: Expense[];
  isPhone: boolean;
  categories: Category[];
  /** Show who holds the card (View all, Waiting for me). */
  showHolder: boolean;
  shownCents: number;
  shownCount: number;
  onOpen: (e: Expense) => void;
  /** Absent without Send reminders / Void any / Delete. */
  selection?: ListSelection | null;
  /** A desktop row's ⋯ (Void, Delete…); a row with no items shows none. Phone cards open the receipt, whose ⋯ has them. */
  rowActions?: (e: Expense) => RowMenuItem[];
  /** The branch's today, for the phone's "Today" / "Yesterday" day headings. */
  today?: string;
  /** Phone, Waiting for me: Send back / Approve on the row. */
  quick?: QuickActions;
};

/**
 * The expenses: a table on desktop (Category and the receipt fold away under
 * 1024px), cards on a phone, and under them the total of what's listed. A row
 * opens the expense. With Send reminders a checkbox column (a phone's Select
 * mode) ticks receipts that aren't approved yet.
 */
export default function ExpenseList({ rows, isPhone, categories, showHolder, shownCents, shownCount, onOpen, selection = null, rowActions, today = '', quick }: ExpenseListProps) {
  const total = (
    <>
      <span>{shownCount} {shownCount === 1 ? 'expense' : 'expenses'}</span>
      <span>{formatMoney(shownCents)}</span>
    </>
  );
  if (isPhone) {
    return <PhoneRows rows={rows} today={today} categories={categories} showHolder={showHolder} selection={selection} onOpen={onOpen} quick={quick} />;
  }
  return (
    <div className="ccr-table-wrap">
      <table className="ccr-table">
        <thead>
          <tr>
            {selection ? (
              <th className="ccr-sel">
                <input type="checkbox" aria-label="Select all shown" checked={selection.allShown} onChange={selection.onToggleAll} />
              </th>
            ) : null}
            <th>Date</th>{showHolder ? <th>Cardholder &amp; card</th> : null}<th>Merchant</th><th className="ccr-col-wide">Category</th>
            <th className="ccr-num">Amount</th><th>Status</th><th className="ccr-col-wide">Receipt</th>
            {rowActions ? <th className="ccr-rowmenu" aria-label="Actions" /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const rowClass = [selection?.selected.has(e.id) ? 'is-ticked' : '', rowTone(e)].filter(Boolean).join(' ');
            return (
              <tr key={e.id} onClick={() => onOpen(e)} className={rowClass || undefined} title={toneTitle(e)}>
                {selection ? (
                  <td className="ccr-sel" onClick={(ev) => ev.stopPropagation()}>
                    {selection.selectable(e) ? (
                      <input type="checkbox" aria-label={`Select ${e.merchant} ${formatMoney(e.cents)}`}
                        checked={selection.selected.has(e.id)} onChange={() => selection.onToggle(e.id)} />
                    ) : null}
                  </td>
                ) : null}
                <td className="ccr-st-date">
                  <button type="button" className="ccr-date-open" onClick={(ev) => { ev.stopPropagation(); onOpen(e); }}
                    aria-label={`Open ${e.merchant} ${formatMoney(e.cents)}`}>
                    {usDate(e.date)}
                  </button>
                </td>
                {showHolder ? (
                  <td>
                    <div className="ccr-st-who"><span className="ccr-av" aria-hidden="true">{(e.holderName || '?')[0].toUpperCase()}</span><span className="ccr-st-name">{e.holderName}</span></div>
                    <div className="ccr-st-card">{e.location ? <span className={`ccr-branch ${branchClass(e.location)}`}>{e.location}</span> : null}<span>{e.cardLabel}</span></div>
                  </td>
                ) : null}
                <td><div className="ccr-st-m">{e.merchant}{e.statementKind ? <span className="ccr-tag" style={{ marginLeft: 8 }}>{statementKindLabel(e.statementKind)}</span> : null}</div></td>
                <td className="ccr-col-wide">{e.category ? categoryText(categories, e) : <span className="ccr-muted">Not picked</span>}</td>
                <td className={`ccr-num ccr-amt${isBigReceipt(e.cents, e.secondLimitCents) ? ' is-big' : ''}`} title={isBigReceipt(e.cents, e.secondLimitCents) ? `${limitLabel(e.secondLimitCents)} or more` : undefined}>{formatMoney(e.cents)}</td>
                <td><ExpenseStatus e={e} categories={categories} /></td>
                <td className="ccr-col-wide"><Thumb e={e} /></td>
                {rowActions ? (
                  <td className="ccr-rowmenu" onClick={(ev) => ev.stopPropagation()}>
                    {(() => { const items = rowActions(e); return items.length ? <RowMenu label={`Actions for ${e.merchant} ${formatMoney(e.cents)}`} items={items} /> : null; })()}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="ccr-shown">{total}</div>
    </div>
  );
}
