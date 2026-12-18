/**
 * Download receipts for audit (2026-12-09; design: claude.ai artifact "Card Receipts Export Pop-up", boards Audit and
 * AuditZip; the owner's calls that day): every receipt file of a period in ZIPs an auditor can read, with an Excel list of
 * every charge. Shared by the server (which plans and builds the ZIPs) and the screen (the pop-up's words).
 *
 * - Folders by bank, then month: `Amex/2026-11/2026-11-05 MARU92069 Mayuri Bakery 123.45.jpg`; a payment's other files
 *   get " (2)", " (3)"; voided receipts (only when asked) go under `Voided/`.
 * - The Excel ("Receipts index.xlsx", in every ZIP) has one row per charge, a file or not, with where its files are,
 *   and a total per bank (`withBankTotals`).
 * - ZIPs of up to 500 MB each (`AUDIT_PART_BYTES`), kept 24 hours.
 * - Only Accounting and Admins holding Export all (`mayDownloadAudit`).
 *
 * Nothing in S3 is renamed: the names exist only inside the ZIP.
 */
import { CARD_RECEIPTS, exportRows, issuerName, PRIVATE_RECEIPT_KEY_PREFIX, privateReceiptNameOf, receiptFilesOf, type ExportExpense } from './cardReceipts.ts';
import { givesAccountingApproval } from './receiptApproval.ts';
import { isDay } from './paymentsReceived.ts';

export const AUDIT_PART_BYTES = 500 * 1024 * 1024;
/** How long a finished ZIP can be downloaded (the bucket deletes `private/exports/` after a day). */
export const AUDIT_KEEP_HOURS = 24;
/** The longest period one download covers (five years, the time receipts are kept). */
export const AUDIT_MAX_DAYS = 5 * 366;
export const AUDIT_INDEX_NAME = 'Receipts index.xlsx';
/** Where the finished ZIPs go: under private/ (the CDN refuses it), in the folder the bucket empties after a day. */
export const AUDIT_ZIP_PREFIX = 'private/exports/receipt-audits/';

export type AuditBank = '' | 'amex' | 'encore';
export type AuditChoice = { from: string; to: string; bank: AuditBank; includeVoided: boolean };

/** Only Accounting and Admins, and only with Export all (owner, 2026-12-09). */
export function mayDownloadAudit(user: { role?: unknown; permissions?: readonly string[] | null } | null | undefined): boolean {
  if (!user) return false;
  return givesAccountingApproval(user) && (user.permissions || []).includes(CARD_RECEIPTS.EXPORT_ALL);
}

const dayNumber = (day: string) => Math.round(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000);

/** What's wrong with a choice, or ''. */
export function auditChoiceProblem(c: Partial<AuditChoice> | null | undefined): string {
  const from = String(c?.from ?? '');
  const to = String(c?.to ?? '');
  if (!isDay(from) || !isDay(to)) return 'Pick the first and last day.';
  if (from > to) return 'The first day must be on or before the last day.';
  if (dayNumber(to) - dayNumber(from) + 1 > AUDIT_MAX_DAYS) return 'Pick at most five years.';
  if (!['', 'amex', 'encore'].includes(String(c?.bank ?? ''))) return 'Pick Amex, Encore or both.';
  return '';
}

/** The choice as the server keeps it, or null when it isn't one. */
export function cleanAuditChoice(raw: unknown): AuditChoice | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const c: AuditChoice = { from: String(r.from ?? ''), to: String(r.to ?? ''), bank: String(r.bank ?? '') as AuditBank, includeVoided: r.includeVoided === true };
  return auditChoiceProblem(c) ? null : c;
}

/** The quick picks: this tax year, this quarter (both up to their last day). */
export function auditQuickPeriods(today: string): { year: { from: string; to: string; label: string }; quarter: { from: string; to: string; label: string } } {
  const y = today.slice(0, 4);
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const first = String(q * 3 + 1).padStart(2, '0');
  const lastMonth = q * 3 + 3;
  const lastDay = new Date(Date.UTC(Number(y), lastMonth, 0)).getUTCDate();
  return {
    year: { from: `${y}-01-01`, to: `${y}-12-31`, label: `Tax year ${y}` },
    quarter: { from: `${y}-${first}-01`, to: `${y}-${String(lastMonth).padStart(2, '0')}-${lastDay}`, label: `Q${q + 1} ${y}` }
  };
}

/** The period in a file name: `2026` for a whole year, `2026-Q4` for a quarter, else `from_to`. */
export function auditPeriodKey(from: string, to: string): string {
  const y = from.slice(0, 4);
  if (from === `${y}-01-01` && to === `${y}-12-31`) return y;
  const q = auditQuickPeriods(from).quarter;
  if (q.from === from && q.to === to) return `${y}-Q${Math.floor((Number(from.slice(5, 7)) - 1) / 3) + 1}`;
  return `${from}_${to}`;
}

/** A ZIP's name: `receipts-2026-amex-encore.zip`, or `…-part-1-of-3.zip`. */
export function auditZipName(c: Pick<AuditChoice, 'from' | 'to' | 'bank'>, part: number, parts: number): string {
  const bank = c.bank || 'amex-encore';
  return `receipts-${auditPeriodKey(c.from, c.to)}-${bank}${parts > 1 ? `-part-${part}-of-${parts}` : ''}.zip`;
}

// ── Names inside the ZIP ────────────────────────────────────────────────────

/** A piece of a file name every computer accepts: no / \ : * ? " < > | or control characters, no trailing dot or space. */
export function safeNamePart(v: unknown, max = 60): string {
  const s = String(v ?? '')
    // Typographic quotes and dashes as plain ones (some unzip tools show them garbled).
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u2013\u2014]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[. ]+$/, '');
  return s;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** 12345 → "123.45", -5820 → "-58.20" (no $ or thousands commas: a file name). */
export const auditAmount = (cents: number) => `${cents < 0 ? '-' : ''}${(Math.abs(Math.round(cents)) / 100).toFixed(2)}`;

/** The extension of a stored file's name, lower case, with the dot ('' when it has none). */
const extOf = (name: string) => {
  const m = /(\.[A-Za-z0-9]{2,5})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
};

/** The S3 key of a receipt file this app keeps privately, or '' (an old public link, a disk file: not in the ZIP). */
export const auditKeyOf = (url: string): string => {
  const name = privateReceiptNameOf(url);
  return name ? `${PRIVATE_RECEIPT_KEY_PREFIX}${name}` : '';
};

export type AuditExpense = ExportExpense & {
  id: string;
  issuer?: string;
  /** The view's `voided` is `{ at, by, reason }` or null. */
  voided?: unknown;
};

/** The folder an expense's files go in: `Amex/2026-11`, or `Voided/Amex/2026-11`. */
export function auditFolder(e: Pick<AuditExpense, 'issuer' | 'date' | 'voided'>): string {
  const bank = issuerName(String(e.issuer || 'amex'));
  return `${e.voided ? 'Voided/' : ''}${bank}/${String(e.date || '').slice(0, 7) || 'No date'}`;
}

/** A file's name without its extension: day · card · merchant · amount, with " (n)" for a payment's n-th file. */
export function auditFileStem(e: Pick<AuditExpense, 'date' | 'cardLabel' | 'merchant' | 'cents'>, n: number): string {
  const parts = [safeNamePart(e.date, 10), safeNamePart(e.cardLabel, 20), safeNamePart(e.merchant) || 'Receipt', auditAmount(Number(e.cents) || 0)].filter(Boolean);
  return `${parts.join(' ')}${n > 1 ? ` (${n})` : ''}`;
}

// ── The plan ────────────────────────────────────────────────────────────────

export type AuditEntry = { key: string; path: string; bytes: number; part: number; expenseId: string };
export type AuditPart = { n: number; files: number; bytes: number };
export type AuditRow = Record<string, string | number>;
export type AuditPlan = {
  entries: AuditEntry[];
  parts: AuditPart[];
  rows: AuditRow[];
  receipts: number;
  files: number;
  bytes: number;
  /** Charges with no file in the ZIP: lost receipts, statement fees and refunds, missing ones, old links. */
  noFile: number;
};

const NO_FILE_REASON = (e: AuditExpense, hadLink: boolean): string => {
  if (hadLink) return 'No file · not in storage';
  if (e.lostReason) return `No file · Lost receipt: ${e.lostReason}`;
  if (e.statementKind === 'refund') return 'No file · refund on the statement';
  if (e.statementKind === 'fee') return 'No file · bank fee';
  if (e.statementKind === 'refunded_charge') return 'No file · charge refunded';
  if (e.status === 'missing') return 'No file · receipt missing';
  return 'No file';
};

const byBankDayMerchant = (a: AuditExpense, b: AuditExpense) =>
  Number(Boolean(a.voided)) - Number(Boolean(b.voided))
  || issuerName(String(a.issuer || 'amex')).localeCompare(issuerName(String(b.issuer || 'amex')))
  || String(a.date).localeCompare(String(b.date))
  || String(a.merchant || '').localeCompare(String(b.merchant || ''))
  || String(a.id).localeCompare(String(b.id));

/**
 * Every file's place in the ZIPs and every charge's row in the index. `sizes` is each stored file's size by key (read
 * from S3); a file not there is left out and its row says so. Files are put into ZIPs in order until the next one would
 * pass `partBytes` (a single bigger file gets a ZIP of its own).
 */
export function planAudit(
  expenses: readonly AuditExpense[],
  sizes: ReadonlyMap<string, number>,
  { includeVoided = false, partBytes = AUDIT_PART_BYTES, categories = [] as Parameters<typeof exportRows>[1] } = {}
): AuditPlan {
  const list = expenses.filter((e) => includeVoided || !e.voided).slice().sort(byBankDayMerchant);
  const used = new Set<string>();
  const unique = (folder: string, stem: string, ext: string) => {
    let path = `${folder}/${stem}${ext}`;
    for (let i = 2; used.has(path.toLowerCase()); i++) path = `${folder}/${stem} [${i}]${ext}`;
    used.add(path.toLowerCase());
    return path;
  };

  const entries: AuditEntry[] = [];
  const rows: AuditRow[] = [];
  const parts: AuditPart[] = [];
  let current: AuditPart | null = null;
  let noFile = 0;
  for (const e of list) {
    const urls = receiptFilesOf(e);
    const mine: AuditEntry[] = [];
    let hadLink = false;
    urls.forEach((url, i) => {
      const key = auditKeyOf(url);
      const bytes = key ? sizes.get(key) : undefined;
      if (bytes === undefined) { hadLink = true; return; }
      const ext = extOf(key);
      const path = unique(auditFolder(e), auditFileStem(e, i + 1), ext);
      if (!current || (current.files > 0 && current.bytes + bytes > partBytes)) {
        current = { n: parts.length + 1, files: 0, bytes: 0 };
        parts.push(current);
      }
      current.files += 1;
      current.bytes += bytes;
      mine.push({ key, path, bytes, part: current.n, expenseId: String(e.id) });
    });
    entries.push(...mine);
    if (!mine.length) noFile += 1;
    const [base] = exportRows([{ ...e, voided: undefined }], categories);
    rows.push({
      ...base,
      Voided: e.voided ? `Yes${voidReasonOf(e.voided)}` : '',
      File: mine.length
        ? mine.map((m) => m.path).join('\n') + (mine.length < urls.length ? '\n(some files not in storage)' : '')
        : NO_FILE_REASON(e, hadLink),
      ZIP: [...new Set(mine.map((m) => m.part))].join(', ')
    });
  }
  // Charges with no file at all still get a ZIP: the Excel list is what an auditor reads first.
  if (!parts.length && list.length) parts.push({ n: 1, files: 0, bytes: 0 });
  return {
    entries,
    parts,
    rows,
    receipts: list.length,
    files: entries.length,
    bytes: entries.reduce((s, x) => s + x.bytes, 0),
    noFile
  };
}

const voidReasonOf = (v: unknown) => {
  const reason = v && typeof v === 'object' ? String((v as { reason?: unknown }).reason ?? '') : '';
  return reason ? `: ${reason}` : '';
};

/** The index's rows with each ZIP number replaced by that ZIP's file name (written once the number of ZIPs is known). */
export function rowsWithZipNames(rows: readonly AuditRow[], c: Pick<AuditChoice, 'from' | 'to' | 'bank'>, parts: number): AuditRow[] {
  return rows.map((r) => ({
    ...r,
    ZIP: String(r.ZIP || '').split(', ').filter(Boolean).map((n) => auditZipName(c, Number(n), parts)).join('\n')
  }));
}

/**
 * The index's rows with a total after each bank's charges, then one for both banks when the file holds two
 * (owner, 2026-12-09). Voided receipts come after the totals and are not counted: the bank's report has no such charge.
 * Sums are worked in cents, so the total reads the same as the bank's.
 */
export function withBankTotals(rows: readonly AuditRow[]): AuditRow[] {
  const live = rows.filter((r) => !r.Voided);
  const voided = rows.filter((r) => r.Voided);
  const banks: Array<{ bank: string; cents: number; count: number }> = [];
  const out: AuditRow[] = [];
  const total = (label: string, bank: string, cents: number, count: number): AuditRow => ({
    'Transaction Date': label,
    'Spent Amount': cents / 100,
    Bank: bank,
    File: `${fmt(count)} charge${count === 1 ? '' : 's'}${voided.length ? '; voided receipts not counted' : ''}`
  });
  for (const r of live) {
    const bank = String(r.Bank || 'Amex');
    let last = banks[banks.length - 1];
    if (!last || last.bank !== bank) {
      if (last) out.push(total(`${last.bank} total`, last.bank, last.cents, last.count));
      last = { bank, cents: 0, count: 0 };
      banks.push(last);
    }
    last.cents += Math.round(Number(r['Spent Amount'] || 0) * 100);
    last.count += 1;
    out.push(r);
  }
  const last = banks[banks.length - 1];
  if (last) out.push(total(`${last.bank} total`, last.bank, last.cents, last.count));
  if (banks.length > 1) {
    out.push(total(`${banks.map((b) => b.bank).join(' and ')} total`, '', banks.reduce((n, b) => n + b.cents, 0), banks.reduce((n, b) => n + b.count, 0)));
  }
  return [...out, ...voided];
}

// ── Words ───────────────────────────────────────────────────────────────────

export const sizeText = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1000) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  return bytes > 0 ? 'under 0.1 MB' : '0 MB';
};

export type AuditSummary = { receipts: number; files: number; bytes: number; noFile: number; parts: number };
export function auditSummaryLines(s: AuditSummary): { count: string; size: string; noFile: string } {
  return {
    count: `${fmt(s.receipts)} receipt${s.receipts === 1 ? '' : 's'} · ${fmt(s.files)} file${s.files === 1 ? '' : 's'}`,
    size: s.files ? `About ${sizeText(s.bytes)}${s.parts > 1 ? `, in ${s.parts} ZIPs of up to 500 MB` : ', one ZIP'}` : 'No files in this period',
    noFile: s.noFile ? `${fmt(s.noFile)} charge${s.noFile === 1 ? ' has' : 's have'} no file (lost receipts, fees, refunds) and ${s.noFile === 1 ? 'is' : 'are'} listed in the Excel` : ''
  };
}

export type AuditStatus = 'queued' | 'working' | 'ready' | 'failed' | 'expired';
