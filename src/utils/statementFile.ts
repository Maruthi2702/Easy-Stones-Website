/**
 * Credit Card Receipts → Statements: the uploaded file itself is kept (2026-12-17, owner: "download the report"), privately,
 * and an uploads-log row offers it back to people who may export. These are the two small rules around that: where a file
 * lives and what its download is called. Shared by the server and its tests.
 */
import { issuerLabel, type Issuer } from './amexStatement.ts';

/** The S3 prefix the CDN refuses (like `private/CardReceipts/`): a statement's file is only opened through the route. */
export const STATEMENT_FILE_KEY_PREFIX = 'private/CardStatements/';

/** An upload's key in the store: one file per upload, named by the upload's id so nothing else can reach it. */
export const statementFileKey = (importId: string) => `${STATEMENT_FILE_KEY_PREFIX}${importId}.xlsx`;

/** An upload id as the route accepts it (ours are hex / url-safe; anything else is a 404 before the database is asked). */
export const isImportId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

/**
 * The name the download is saved as: the file's own name, cleaned of anything a file system or a header could mind, always
 * ending `.xlsx`; "Amex statement.xlsx" when the upload recorded no name.
 */
export function statementDownloadName(fileName: unknown, issuer: Issuer): string {
  const base = String(fileName ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  if (!base) return `${issuerLabel(issuer)} statement.xlsx`;
  return /\.xlsx$/i.test(base) ? base : `${base.replace(/\.[A-Za-z0-9]{1,5}$/, '')}.xlsx`;
}
