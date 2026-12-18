import { BANK_FILTERS } from './cardReceipts.ts';
import { statementMonthLabel } from './statementMonth.ts';
import { NOT_ON_STATEMENT, bankName, type StatementScope } from './statementScope.ts';

/**
 * What the Credit Card Receipts "Export…" pop-up offers and names (2026-11-23;
 * claude.ai artifact "Card Receipts Export Pop-up"). One pop-up with three
 * choices — Card, Months, Format — instead of a menu item for every mix.
 *
 * - **The period on screen** (the month shown, or the custom From–To when one is set; 2026-12-04) needs the Export
 *   switch, **All months** needs Export all.
 * - A PDF is one month only (a company month is already ~1,000 lines; every
 *   month would run to hundreds of pages), so PDF and All months exclude each
 *   other: the one left out is greyed in its list.
 */

export type ExportFormat = 'xlsx' | 'pdf';
export type ExportMonths = 'month' | 'all';
export type ExportChoice = { bank: string; months: ExportMonths; format: ExportFormat };
export type ExportPermissions = { canExport: boolean; canExportAll: boolean };

/** Where the pop-up opens: this month if the login may, else all months; Excel; the Card filter's bank. */
export const startingChoice = (perms: ExportPermissions, bank = ''): ExportChoice => ({
  bank: BANK_FILTERS.some((b) => b.key === bank) ? bank : '',
  months: perms.canExport ? 'month' : 'all',
  format: 'xlsx'
});

/** A PDF is one period's only (a month or a custom range), and only for a login that may export a month. */
export const pdfAllowed = (choice: ExportChoice, perms: ExportPermissions) => perms.canExport && choice.months === 'month';

/** All months needs its own switch and is Excel's alone. */
export const allMonthsAllowed = (choice: ExportChoice, perms: ExportPermissions) => perms.canExportAll && choice.format === 'xlsx';

/** The month needs the Export switch. */
export const thisMonthAllowed = (perms: ExportPermissions) => perms.canExport;

/** The Months field is only worth showing a login that can pick between the two. */
export const showMonths = (perms: ExportPermissions) => perms.canExportAll;

/**
 * The period the page is on, as the file name and the server's query know it: a custom From–To when there is one
 * (2026-12-04, owner: Export follows the range on screen), else the month. '2026-10-27_2026-11-27' · '2026-11'.
 */
export const exportPeriodKey = (month: string, range?: { from: string; to: string } | null, statement?: StatementScope | null) =>
  statement ? (statement.month === NOT_ON_STATEMENT ? 'not-on-a-statement' : `statement-${statement.month}`) : range ? `${range.from}_${range.to}` : month;

/**
 * A statement picked in Period (2026-12-11, phase 2 of "Statement month"): Export… follows it — the period is that bank's statement, and
 * the card is that bank when the pick names one; with both banks (the Period calendar's way since 2026-12-18) the card is the pop-up's own. "November 2026 statement" · "Not on a statement yet".
 */
export const statementPeriodText = (s: StatementScope) => (s.month === NOT_ON_STATEMENT ? 'Not on a statement yet' : `${statementMonthLabel(s.month)} statement`);
/** The bank a file is for: the picked statement's own when it is the period exported, else the pop-up's Card. */
export const exportBank = (choice: ExportChoice, statement?: StatementScope | null) => (statement && choice.months === 'month' ? statement.issuer || choice.bank : choice.bank);
/** "November 2026 statement" (or "Amex, November 2026 statement" when the pick names a bank) for the pop-up's Period list. */
export const statementOptionLabel = (s: StatementScope) => (s.issuer ? `${bankName(s.issuer)}, ${s.month === NOT_ON_STATEMENT ? 'not on a statement yet' : statementPeriodText(s)}` : statementPeriodText(s));

/** card-receipts-2026-11-amex.pdf · card-receipts-2026-10-27_2026-11-27.xlsx · card-receipts-all.xlsx */
export const exportFileName = (choice: ExportChoice, period: string) =>
  `card-receipts-${choice.months === 'all' ? 'all' : period}${choice.bank ? `-${choice.bank}` : ''}.${choice.format}`;

/** The line under the PDF's title: "November 2026 · Amex" (or "Oct 27 – Nov 27, 2026 · Amex" for a custom range). */
export const exportScope = (choice: ExportChoice, periodText: string) =>
  [periodText, BANK_FILTERS.find((b) => b.key === choice.bank)?.label || 'Amex and Encore'].join(' · ');
