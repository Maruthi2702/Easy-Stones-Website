import { formatMoney } from '../../utils/cardReceipts';
import { statementMonthLabel } from '../../utils/statementMonth';
import { bankName, type StatementScope } from '../../utils/statementScope';
import type { TieOut } from '../../utils/statementTieOut';
import type { Expense } from './types';

/**
 * The words on the tie-out strip (2026-12-11; claude.ai artifact "Statement month filter — Expenses, Waiting for me, Statements",
 * https://claude.ai/artifact/2K4zqBnU2PWBmvumg9uXqR): one bank's statement month against its expenses. The server works the numbers
 * (src/utils/statementTieOut.ts); this only says them, so every screen reads the same sentence.
 */
export type Tone = 'ok' | 'warn' | 'idle';
export type Stat = { label: string; big: string; small: string; tone: Tone | 'plain' };
export type StripWords = { title: string; sub: string; pill: string; tone: Tone; stats: Stat[]; foot: string; empty: boolean };

const n = (x: number) => x.toLocaleString('en-US');
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayWords = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''} ${Number(iso.slice(8, 10))}`;
const periodWords = (p: { from: string | null; to: string | null } | null | undefined) => (p?.from && p.to ? `${dayWords(p.from)} – ${dayWords(p.to)}` : '');

/** A real statement month. `waitingHere` (Waiting for me) is how many of the list wait for the viewer; given, the strip is the slim one. */
export function stripWords(t: TieOut & { period?: { from: string | null; to: string | null } | null }, scope: StatementScope, waitingHere?: number): StripWords {
  const title = `${statementMonthLabel(scope.month)} statement`;
  const sub = [periodWords(t.period), t.lines ? plural(t.lines, 'line', 'lines') : ''].filter(Boolean).join(' · ');
  if (!t.lines) return { title, sub: 'No file uploaded', pill: 'No statement yet', tone: 'idle', stats: [], foot: '', empty: true };
  const pill = t.ties ? 'Ties out' : `${plural(t.leftOut.count, 'line has', 'lines have')} no expense`;
  const tone: Tone = t.ties ? 'ok' : 'warn';
  const pay = t.payments.count ? ` The ${plural(t.payments.count, 'card payment', 'card payments')} ${t.payments.count === 1 ? 'is' : 'are'} not in the P&L.` : '';
  const stats: Stat[] = [
    { label: 'On the statement (P&L)', big: n(t.statement.count), small: formatMoney(t.statement.cents), tone: 'plain' },
    { label: 'In this list', big: n(t.inList.count), small: formatMoney(t.inList.cents), tone: 'plain' },
    { label: 'Left out', big: n(t.leftOut.count), small: formatMoney(t.leftOut.cents), tone: t.leftOut.count ? 'warn' : 'ok' },
    { label: 'Card payments', big: n(t.payments.count), small: `${formatMoney(t.payments.cents)} · not in the P&L`, tone: 'plain' }
  ];
  const sum = t.ties
    ? `${n(t.inList.count)}${t.payments.count ? ` + ${plural(t.payments.count, 'card payment', 'card payments')}` : ''} = ${plural(t.lines, 'line', 'lines')} in the statement’s file.`
    : `${n(t.inList.count)} + ${n(t.leftOut.count)} left out = ${n(t.statement.count)}${t.payments.count ? `, plus ${plural(t.payments.count, 'card payment', 'card payments')} = ${plural(t.lines, 'line', 'lines')}` : ''} in the statement’s file.`;
  const foot = waitingHere != null
    ? `${n(waitingHere)} of the ${n(t.inList.count)} receipts on this statement wait for you · the statement has ${n(t.statement.count)} lines · ${formatMoney(t.statement.cents)}, ${t.leftOut.count ? `${n(t.leftOut.count)} with no expense.` : 'every one with an expense.'}${pay}`
    : sum;
  return { title, sub, pill, tone, stats, foot, empty: false };
}

/** "Not on a statement yet": worked from the receipts the list holds (they are the whole answer, there is no statement to read). */
export function noStatementWords(list: readonly Expense[], scope: StatementScope): StripWords {
  const bank = bankName(scope.issuer);
  const cents = list.reduce((s, e) => s + e.cents, 0);
  const oldest = list.reduce<string>((m, e) => (!m || e.date < m ? e.date : m), '');
  const waiting = list.filter((e) => e.status === 'waiting').length;
  const unfinished = list.filter((e) => e.status === 'draft' || e.status === 'sent_back').length;
  return {
    title: 'Not on a statement yet', sub: `Receipts no ${bank} statement line answers`,
    pill: list.length ? `${n(list.length)} to chase` : 'Nothing to chase', tone: list.length ? 'warn' : 'ok',
    stats: [
      { label: 'Receipts', big: n(list.length), small: formatMoney(cents), tone: list.length ? 'warn' : 'ok' },
      { label: 'Oldest', big: oldest ? dayWords(oldest) : '–', small: 'charge may not have posted', tone: 'plain' },
      { label: 'Waiting for approval', big: n(waiting), small: 'receipt is in, charge is not', tone: 'plain' },
      { label: 'Sent back or draft', big: n(unfinished), small: 'cardholder still has to finish', tone: 'plain' }
    ],
    foot: 'These belong to no statement month yet. Upload the next statement and the check will place them.', empty: false
  };
}
