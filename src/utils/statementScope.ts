/**
 * Credit Card Receipts → "Statement month" in the Period calendar (2026-12-11, owner; claude.ai artifact "Statement month filter —
 * Expenses, Waiting for me, Statements", https://claude.ai/artifact/2K4zqBnU2PWBmvumg9uXqR). Accounting and Admin can show the
 * receipts that answer one bank's statement, whatever their own day: Amex's Oct 30 – Nov 27 statement is November, the Oct 27
 * receipt on it included. One bank at a time (owner), because each statement ties to its own file.
 *
 * A receipt's statement month is its linked statement line's month (`card_statement_lines.expense_id`), never copied onto the
 * receipt, so it can't go stale when a line is moved to another month. `none` is "Not on a statement yet": the bank's receipts
 * from its start day that no statement line answers (what to chase before the month closes).
 *
 * Shared by the server (src/routes/cardReceipts.ts, src/db/cardReceipts) and the screens. Nothing here reads a database.
 */
import { isStatementMonth, statementMonthLabel } from './statementMonth.ts';

export const SCOPE_BANKS = ['amex', 'encore'] as const;
export type ScopeBank = typeof SCOPE_BANKS[number];
/** The month value of "Not on a statement yet". */
export const NOT_ON_STATEMENT = 'none';

/**
 * What the list is narrowed to: a statement month, or the receipts on no statement. `issuer` is '' for **both banks** (2026-12-18,
 * owner: pick the month, let the Card filter choose the bank) — the Period calendar never asks for a bank any more; a bank is only
 * set by a caller that wants one (an export's card choice, a tie-out strip, an older saved pick).
 */
export type StatementScope = { issuer: ScopeBank | ''; month: string };

export const isScopeBank = (v: unknown): v is ScopeBank => v === 'amex' || v === 'encore';
export const isNoStatement = (s: { month: string }) => s.month === NOT_ON_STATEMENT;

/** The request's `statementMonth` + optional `bank`: null when neither is sent, a problem when one is wrong; no bank = both banks. */
export function parseScope(month: unknown, bank: unknown): { scope: StatementScope | null; problem?: undefined } | { scope?: undefined; problem: string } {
  const m = String(month ?? ''), b = String(bank ?? '');
  if (!m && !b) return { scope: null };
  if (!m) return { problem: 'Provide a statement month as YYYY-MM.' };
  if (b && !isScopeBank(b)) return { problem: 'Pick Amex or Encore, or leave the bank out for both.' };
  if (m !== NOT_ON_STATEMENT && !isStatementMonth(m)) return { problem: 'Provide a statement month as YYYY-MM.' };
  return { scope: { issuer: isScopeBank(b) ? b : '', month: m } };
}

/** A stable string for the pick (an answer for another pick is ignored). */
export const scopeKey = (s: StatementScope | null | undefined) => (s ? `${s.issuer}:${s.month}` : '');

export const bankName = (b: string) => (b === 'encore' ? 'Encore' : 'Amex');
/** The scope's bank for words: "Amex", "Encore", or "Both banks". */
export const scopeBankName = (s: { issuer: string }) => (s.issuer ? bankName(s.issuer) : 'Both banks');

/** "Amex · November 2026 statement" / "Both banks · not on a statement yet". */
export const scopeLabel = (s: StatementScope) => `${scopeBankName(s)} · ${isNoStatement(s) ? 'not on a statement yet' : `${statementMonthLabel(s.month)} statement`}`;
