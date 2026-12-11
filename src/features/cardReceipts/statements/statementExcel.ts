import { STATEMENT_EXPORT_HEADER, statementExportFooter, statementExportRows, statementFileName, statementMonthLabel, statementTotals, checkAgainstSummary, type BankSummary, type StatementExportLine } from '../../../utils/statementMonth';

/** A private receipt's link is this site's own address: it opens only for someone signed in who may see it. */
const withSite = (u: string) => (u.startsWith('/') ? `${window.location.origin}${u}` : u);
/** Excel's money format, as the Expenses download: dollar sign, thousands comma, two decimals, a minus for credits. */
const MONEY_FORMAT = '$#,##0.00;-$#,##0.00';

/**
 * The statement's download (claude.ai artifact "Statements by statement month", board Download; 2026-12-11): sheet **Lines** — one
 * row per line of the bank's statement month, card payments marked Payment so the column adds up to the bank's statement, then the
 * two totals — and sheet **Summary**: the totals by kind and, when the upload had one, the bank's own summary beside them.
 */
export async function writeStatementExcel(lines: readonly StatementExportLine[], month: string, issuer: string, bankSummary: BankSummary | null) {
  const XLSX = await import('xlsx');
  const bank = issuer === 'encore' ? 'Encore' : 'Amex';
  const rows = statementExportRows(lines.map((l) => ({ ...l, receiptLink: l.receiptLink ? withSite(l.receiptLink) : '' })));
  const totals = statementTotals(lines);
  const ws = XLSX.utils.json_to_sheet(rows);
  const header = STATEMENT_EXPORT_HEADER;
  if (!rows.length) XLSX.utils.sheet_add_aoa(ws, [header], { origin: 0 });
  const amountCol = header.indexOf('Spent Amount');
  // The two totals under the last row, label in the Description column.
  const descCol = header.indexOf('Description');
  const footer = statementExportFooter(totals).map((f) => header.map((_, c) => (c === descCol ? f.label : c === amountCol ? f.cents / 100 : '')));
  XLSX.utils.sheet_add_aoa(ws, [[], ...footer], { origin: -1 });
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = 1; r <= range.e.r; r += 1) {
    const cell = ws[XLSX.utils.encode_cell({ r, c: amountCol })];
    if (cell && cell.t === 'n') cell.z = MONEY_FORMAT;
  }
  ws['!cols'] = header.map((h) => ({ wch: h === 'Description' ? 36 : h === 'Spent Amount' ? 14 : Math.max(10, h.length + 2) }));

  const check = checkAgainstSummary(totals, bankSummary);
  const summary: unknown[][] = [
    [`${bank} · ${statementMonthLabel(month)} statement`],
    [],
    ['Line type', 'Lines', 'Total'],
    ['Charges', totals.charges.count, totals.charges.cents / 100],
    ['Interest', totals.interest.count, totals.interest.cents / 100],
    ['Refunds & credits', totals.credits.count, totals.credits.cents / 100],
    ['Card payments', totals.payments.count, totals.payments.cents / 100],
    ['Total, as the bank’s statement', totals.total.count, totals.total.cents / 100],
    ['For the P&L (expenses only, no card payments)', totals.pnl.count, totals.pnl.cents / 100],
    ...(check ? [[], [`Against ${bank}’s summary`, 'The lines', `${bank} says`, ''], ...check.rows.map((r) => [r.label, r.lines / 100, r.bank / 100, r.ok ? 'Same' : 'Different'])] : [])
  ];
  const ss = XLSX.utils.aoa_to_sheet(summary);
  const sr = XLSX.utils.decode_range(ss['!ref'] || 'A1');
  for (let r = 0; r <= sr.e.r; r += 1) for (let c = 1; c <= 2; c += 1) {
    const cell = ss[XLSX.utils.encode_cell({ r, c })];
    // Money in the Total / summary columns, never the line counts.
    if (cell && cell.t === 'n' && (c === 2 || r > 9)) cell.z = MONEY_FORMAT;
  }
  ss['!cols'] = [{ wch: 46 }, { wch: 14 }, { wch: 16 }, { wch: 10 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lines');
  XLSX.utils.book_append_sheet(wb, ss, 'Summary');
  XLSX.writeFile(wb, statementFileName(issuer, month));
}
