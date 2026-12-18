import { API_URL } from '../../../config/api';
import { fileBody } from '../../../api/stagedUpload';
import { authFetch } from '../../../api/authFetch';
import type { ErrorBody } from '../../../types/api';
import type { Issuer, LineKind, LineStatus } from '../../../utils/amexStatement';
import type { LineStage } from '../../../utils/statementStage';
import type { TieOut } from '../../../utils/statementTieOut';
import type { BankSummary, StatementExportLine, StatementTotals, SummaryCheck } from '../../../utils/statementMonth';

/** The Amex check's calls to /api/card-receipts/statements (src/routes/cardReceiptStatements.ts). */

export type StatementLine = {
  reference: string; issuer: Issuer; date: string; description: string; cardMember: string; digits: string; cents: number; kind: LineKind;
  amexCategory: string; cityState: string; cardId: string | null; cardLabel: string; holderId: string; holderName: string;
  expenseId: string | null; expenseStatus: string | null; status: LineStatus;
  /** The Status column (src/utils/statementStage.ts, worked out by the server). Older servers send none. */
  stage?: LineStage;
  /** The cardholder's home branch ('' = none). */
  branch?: string;
};
export type UnknownCard = { issuer: Issuer; digits: string; cardMember: string; charges: number; cents: number; first: string; last: string; suggestedUserId: string };
/** A card that is set up but has no holder yet, with the charges waiting on it (no Missing receipt row until it is assigned). */
export type UnheldCard = { issuer: Issuer; cardId: string; label: string; cardMember: string; charges: number; cents: number; first: string; last: string };
export type StaffPerson = { id: string; name: string; role: string; location: string; active: boolean; card: string; encoreCard: string };
export type StatementUpload = {
  id: string; issuer: Issuer; fileName: string; periodFrom: string | null; periodTo: string | null; lines: number; added: number;
  chargesCents: number; byName: string; at: string;
  /** The statement month it was uploaded on (null before 2026-12-11). */
  statementMonth?: string | null;
  /** The uploaded file itself is kept and can be downloaded (2026-12-17; older uploads and older servers send none). */
  hasFile?: boolean;
  /** What the check found, and (since 2026-12-11) what the file added up to and the bank's own totals. */
  summary?: { totals?: StatementTotals; bank?: BankSummary | null; cycles?: { day: string; month: string; count: number }[] } | null;
};
export type StatementsView = {
  lines: StatementLine[]; unknownCards: UnknownCard[]; /** An older server sends none. */ unheldCards?: UnheldCard[]; missingNow: { count: number; cents: number };
  missingByBank: Record<Issuer, { count: number; cents: number }>;
  /** The same, only for this statement month's lines (an older server sends none). */
  missingMonthByBank?: Record<Issuer, { count: number; cents: number }>;
  imports: StatementUpload[]; people: StaffPerson[]; missingFrom: string;
  /** The uploads on this statement month, newest first (an older server sends none). */
  monthImports?: StatementUpload[];
};
export type CheckResult = { linked: number; created: number; retired: number; cardsFound: number };
export type UploadResult = {
  preview: boolean; lines: number; added: number; known: number; charges: number; chargesCents: number;
  counts: Record<LineStatus, { count: number; cents: number }>; unknownCards: UnknownCard[]; unheldCards?: UnheldCard[]; people: StaffPerson[];
  check: CheckResult; period: { from: string; to: string } | null; missingFrom: string;
  /** The statement month every line goes on (the person's pick), lines that were on another month and moved to it (last upload wins, 2026-12-16), and the days the file's lines are dated. */
  statementMonth: string; moved: { month: string; count: number }[]; dates: { from: string; to: string };
  totals: StatementTotals; summaryCheck: SummaryCheck | null; early: { count: number; from: string; to: string };
  /** Charges this file changed on receipts that were already matched (2026-12-17): `verify` waits for the cardholder, `released` was let go (the card changed). First 200 of `changedCount`. */
  changed?: ChangedCharge[]; changedCount?: number;
};
export type ChangedCharge = {
  reference: string; issuer: string; expenseId: string; userId: string; holder: string; merchant: string; outcome: 'verify' | 'released';
  receipt: { date: string; cents: number }; was: { date: string; cents: number }; now: { date: string; cents: number };
};
/** What an upload is told besides its file: the statement month the person picked. */
export type UploadChoice = { statementMonth?: string };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/card-receipts/statements${path}`, init);
  } catch {
    throw Object.assign(new Error('Couldn’t reach the server. Check your connection and try again.'), { status: 0 });
  }
  const data: ErrorBody & { problems?: string[]; more?: number; digits?: string; code?: string } = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.message || data.error || `Something went wrong (${res.status}).`), {
      status: res.status, problems: data.problems || [], more: data.more || 0, digits: data.digits || '', code: data.code || ''
    });
  }
  return data as T;
}

export const loadStatements = (month: string) => call<StatementsView>(`?month=${encodeURIComponent(month)}`);

const form = (file: File, picks: Record<string, string>, replace: string[] = [], issuer: Issuer = 'amex', choice: UploadChoice = {}) => {
  const cards = Object.entries(picks).filter(([, userId]) => userId).map(([digits, userId]) => ({ digits, userId, replace: replace.includes(digits) }));
  // A big file goes straight to S3 and the request names it (src/api/stagedUpload.ts); a small one is the form it always was.
  return fileBody(file, 'statement', {
    issuer, ...(cards.length ? { cards: JSON.stringify(cards) } : {}),
    ...(choice.statementMonth ? { statementMonth: choice.statementMonth } : {})
  });
};
export const previewUpload = async (file: File, picks: Record<string, string>, replace: string[] = [], issuer: Issuer = 'amex', choice: UploadChoice = {}) =>
  call<UploadResult>('/preview', { method: 'POST', body: await form(file, picks, replace, issuer, choice) });
export const importUpload = async (file: File, picks: Record<string, string>, replace: string[] = [], issuer: Issuer = 'amex', choice: UploadChoice = {}) =>
  call<UploadResult>('/import', { method: 'POST', body: await form(file, picks, replace, issuer, choice) });
/** One bank's statement month, each line with its receipt's details, for the download (needs an Export switch). */
export const loadStatementExport = (month: string, bank: Issuer) =>
  call<{ month: string; issuer: Issuer; lines: StatementExportLine[] }>(`/export?month=${encodeURIComponent(month)}&bank=${bank}`);
/** The file an upload brought, exactly as uploaded: the bytes and the name to save it as (needs an Export switch). */
export async function downloadUploadFile(id: string): Promise<{ blob: Blob; name: string }> {
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/card-receipts/statements/uploads/${encodeURIComponent(id)}/file`);
  } catch {
    throw new Error('Couldn’t reach the server. Check your connection and try again.');
  }
  if (!res.ok) {
    const data: ErrorBody = await res.json().catch(() => ({}));
    throw new Error(data.message || data.error || `Something went wrong (${res.status}).`);
  }
  const named = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('content-disposition') || '')?.[1];
  let name = 'statement.xlsx';
  try { if (named) name = decodeURIComponent(named); } catch { /* keep the plain name */ }
  return { blob: await res.blob(), name };
}
export const setUpCard = (digits: string, userId: string, replace = false, issuer: Issuer = 'amex') =>
  call<{ check: CheckResult }>('/cards', { method: 'POST', body: JSON.stringify({ digits, userId, replace, issuer }) });

/** One bank's statement month against its expenses (the tie-out strip, 2026-12-11). */
export const loadTieOut = (month: string, bank: Issuer) =>
  call<TieOut & { month: string; issuer: Issuer; period: { from: string | null; to: string | null } | null }>(`/tie-out?month=${encodeURIComponent(month)}&bank=${bank}`);
/**
 * The statements the Period calendar's "Statement month" offers, and how many receipts are on none yet. With no bank (the calendar's
 * way, 2026-12-18) a month holds both banks' lines and `banks` says what each has; the Card filter picks the bank afterwards.
 */
export type StatementChoice = { month: string; lines: number; from: string | null; to: string | null; banks?: { issuer: Issuer; lines: number; from: string | null; to: string | null }[] };
export const loadStatementChoices = (bank?: Issuer) =>
  call<{ issuer: Issuer | ''; months: StatementChoice[]; notOnStatement: number }>(bank ? `/months?bank=${bank}` : '/months');
