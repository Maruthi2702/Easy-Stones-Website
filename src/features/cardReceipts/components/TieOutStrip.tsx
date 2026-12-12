import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { isNoStatement, bankName, type StatementScope } from '../../../utils/statementScope';
import { formatMoney, usDate } from '../../../utils/cardReceipts';
import type { LeftOutLine } from '../../../utils/statementTieOut';
import { stripWords, noStatementWords } from '../tieOutView';
import { useTieOut } from '../useTieOut';
import type { Expense } from '../types';

/**
 * Does the statement month tie out? (2026-12-11, owner; claude.ai artifact "Statement month filter — Expenses, Waiting for me,
 * Statements".) Shown on Statements (**full**: four tiles, the reasons, the sum) and on Waiting for me (**slim**: one line; no
 * tiles) while a statement is picked in Period; never on Expenses (owner: "no need of stats in expenses"). The numbers are the
 * server's (`GET /statements/tie-out`); a line with no expense says why, with a way to see those lines in Statements.
 */
export default function TieOutStrip({ scope, variant, expenses, refresh, waitingHere, onShowLines, onUpload, onClear, onAssignCard, onSetUpCards }: {
  scope: StatementScope; variant: 'full' | 'slim';
  /** The list on screen (the Expenses list for this pick): what "Not on a statement yet" is worked from. */
  expenses: readonly Expense[];
  refresh: unknown;
  /** Waiting for me: how many of the statement's receipts wait for the viewer. */
  waitingHere?: number;
  /** "Show in Statements →": opens the Statements tab filtered to those lines. */
  onShowLines: (status: string) => void;
  onUpload: () => void;
  /** Back to the calendar period (the strip's own way out on Statements, where there is no Period field). */
  onClear?: () => void;
  /** A left-out charge on a card nobody holds: opens that card in Cards to assign it (needs Manage cards; without it the Cards tab just shows the card). */
  onAssignCard?: (card: { id: string; label: string }) => void;
  /** A left-out charge on digits no card is set up for: opens Cards, where they are set up. */
  onSetUpCards?: () => void;
}) {
  const none = isNoStatement(scope);
  const { tie, error } = useTieOut(scope, refresh);
  const [open, setOpen] = useState(false);

  const words = none ? noStatementWords(expenses, scope) : tie ? stripWords(tie, scope, variant === 'slim' ? waitingHere : undefined) : null;
  if (!words) {
    return <div className={`ccr-tie ccr-tie--${variant}`} aria-busy={!error}>{error ? <span className="ccr-tie-note is-error" role="alert">{error}</span> : <span className="ccr-tie-note">Working out the statement…</span>}</div>;
  }
  const reasons = !none && tie && !words.empty ? tie.reasons : [];
  const why = reasons.length > 0;

  return (
    <section className={`ccr-tie ccr-tie--${variant}`} aria-label={`${bankName(scope.issuer)} ${words.title}`}>
      <div className="ccr-tie-top">
        <div className="ccr-tie-ttl">
          <span className="ccr-tie-bank">{bankName(scope.issuer).toUpperCase()}</span>
          <b className="ccr-tie-title">{words.title}</b>
          {words.sub ? <span className="ccr-tie-sub">{words.sub}</span> : null}
        </div>
        <span className="ccr-tie-right">
          <span className={`ccr-tie-pill is-${words.tone}`}>{words.pill}</span>
          {onClear ? <button type="button" className="ccr-tie-link is-quiet" onClick={onClear}>Show the calendar month</button> : null}
        </span>
      </div>

      {variant === 'full' && words.stats.length ? (
        <div className="ccr-tie-stats">
          {words.stats.map((s) => (
            <div key={s.label} className="ccr-tie-stat">
              <span className="ccr-tie-sl">{s.label}</span>
              <span className={`ccr-tie-big is-${s.tone}`}>{s.big}</span>
              <span className="ccr-tie-ss">{s.small}</span>
            </div>
          ))}
        </div>
      ) : null}

      {open && why ? (
        <div className="ccr-tie-why" role="region" aria-label="Why these lines have no expense">
          <div className="ccr-tie-whyh">Why {tie!.leftOut.count} {tie!.leftOut.count === 1 ? 'line has' : 'lines have'} no expense</div>
          {reasons.map((r) => {
            const mine = (tie!.leftOutLines ?? []).filter((l) => l.status === r.status && (l.action === 'assign') === Boolean(r.noHolder));
            return (
              <div key={`${r.status}:${r.noHolder ? 'n' : 'h'}`} className="ccr-tie-group">
                <div className="ccr-tie-reason">
                  <span className="ccr-tie-rn">{r.count.toLocaleString('en-US')}</span>
                  <span className="ccr-tie-rt">{r.text}</span>
                  <span className="ccr-tie-rm">{formatMoney(r.cents)}</span>
                  <button type="button" className="ccr-tie-link" onClick={() => onShowLines(r.status)}>Show in Statements →</button>
                </div>
                {mine.map((l) => <LeftOutRow key={l.reference} line={l} onAssignCard={onAssignCard} onSetUpCards={onSetUpCards} />)}
                {r.count > mine.length ? <div className="ccr-tie-more">+ {r.count - mine.length} more in Statements</div> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {words.empty ? (
        <div className="ccr-tie-empty">
          <span>Nothing is uploaded for this bank and month, so there is no statement to tie out to. Expenses, Waiting for me and Statements stay empty until a file is uploaded.</span>
          <button type="button" className="ccr-btn gold" onClick={onUpload}>Upload statement</button>
        </div>
      ) : (
        <div className="ccr-tie-foot">
          <span>{words.foot}</span>
          {why ? (
            <button type="button" className="ccr-tie-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              Why {tie!.leftOut.count}? <ChevronDown size={14} aria-hidden="true" className={open ? 'is-up' : ''} />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** One left-out line, flagged with what accounting can do about it. */
function LeftOutRow({ line, onAssignCard, onSetUpCards }: { line: LeftOutLine; onAssignCard?: (c: { id: string; label: string }) => void; onSetUpCards?: () => void }) {
  return (
    <div className="ccr-tie-line">
      <span className="ccr-tie-ld">{usDate(line.date)}</span>
      <span className="ccr-tie-lt">{line.description}{line.cardLabel ? <span className="ccr-tie-lc"> · {line.cardLabel}</span> : null}</span>
      <span className="ccr-tie-rm">{formatMoney(line.cents)}</span>
      {line.action === 'assign' && onAssignCard ? (
        <button type="button" className="ccr-tie-flag" onClick={() => onAssignCard({ id: line.cardId, label: line.cardLabel })}>Assign cardholder</button>
      ) : line.action === 'setup' && onSetUpCards ? (
        <button type="button" className="ccr-tie-flag" onClick={onSetUpCards}>Set up card</button>
      ) : <span className="ccr-tie-flag is-none" aria-hidden="true" />}
    </div>
  );
}
