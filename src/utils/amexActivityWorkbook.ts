/**
 * Reads Amex's activity export (.xlsx) for the Credit Card Receipts Amex check: the
 * "Transaction Details" sheet (else the first), as rows of cells. Synchronous and CPU-bound,
 * so the server runs it in a worker thread (runWorkbookParse.ts, kind 'amex-activity'); the
 * rules are in amexStatement.ts.
 */
import { read, utils } from 'xlsx';
import { readAmexActivity, type AmexRead } from './amexStatement.ts';
import { readBankSummary } from './statementMonth.ts';

export function readAmexActivityWorkbook(buffer: Buffer): AmexRead {
  const workbook = read(buffer, { type: 'buffer' });
  const name = workbook.SheetNames.find(n => /transaction details/i.test(n)) ?? workbook.SheetNames[0];
  const sheet = name ? workbook.Sheets[name] : undefined;
  if (!sheet) return { lines: [], problems: ['The file has no readable sheet.'], period: null, skippedRows: 0 };
  // raw: amounts stay numbers; the dates are text in Amex's file ("10/29/2026").
  const details = readAmexActivity(utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' }));
  // Amex's own totals, to check the lines against (2026-12-11); a file without the sheet is read as before.
  const summaryName = workbook.SheetNames.find(n => /transaction summary/i.test(n));
  const summarySheet = summaryName ? workbook.Sheets[summaryName] : undefined;
  return { ...details, summary: summarySheet ? readBankSummary(utils.sheet_to_json<unknown[]>(summarySheet, { header: 1, raw: true, defval: '' })) : null };
}
