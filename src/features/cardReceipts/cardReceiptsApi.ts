import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import { dataUrlBody } from '../../api/stagedUpload';
import { queryEntries, type ErrorBody, type Query } from '../../types/api';
import type { ExpenseInput } from '../../utils/cardReceipts';
import { WARM_READER_EVERY_MS, type ReceiptScan } from '../../utils/receiptScan';
import type { UsualCategory } from '../../utils/merchantCategory';
import type { StatementScope } from '../../utils/statementScope';
import type { PhotoDuplicate } from '../../utils/receiptFile';
import type { AskTarget, Card, Category, Expense, Me, Person, RemindBody, AddableHolder, NoReceiptReasonItem, RemindPerson, RemindPreview, RemindResult } from './types';

/**
 * Credit Card Receipts' calls to /api/card-receipts (src/routes/cardReceipts.ts).
 * Each resolves the JSON body or throws an Error whose message can be shown
 * as is; `status`, `problems` (field → message) and `repeat` ride along on it.
 */
async function call<T>(path: string, { method = 'GET', body, query, rawBody, signal }: { method?: string; body?: unknown; query?: Query; rawBody?: string; signal?: AbortSignal } = {}): Promise<T> {
  const qs = query ? `?${new URLSearchParams(queryEntries(query))}` : '';
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/card-receipts${path}${qs}`, {
      method,
      ...(signal ? { signal } : {}),
      ...(rawBody !== undefined ? { body: rawBody } : body !== undefined && { body: JSON.stringify(body) })
    });
  } catch {
    throw Object.assign(new Error('Couldn’t reach the server. Check your connection and try again.'), { status: 0 });
  }
  const data: ErrorBody & { problems?: unknown; repeat?: unknown; changed?: unknown } = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 409 `changed`: someone saved the receipt after this screen read it (`expectedUpdatedAt`).
    const changed = res.status === 409 && Boolean(data.changed);
    throw Object.assign(new Error(changed ? CHANGED_MESSAGE : data.message || data.error || `Something went wrong (${res.status}).`), {
      status: res.status, problems: data.problems || {}, repeat: data.repeat || null, changed
    });
  }
  return data as T;
}

export const CHANGED_MESSAGE = 'This receipt changed after you opened it. Look at it again.';
/** The error a write threw was the receipt changing under it (the screen reloads). */
export const isChanged = (err: unknown) => Boolean((err as { changed?: boolean } | null)?.changed);

export type ExpenseBody = ExpenseInput & { confirmRepeat?: boolean; /** The card it was paid with, when the person holds more than one. */ cardId?: string; /** Added for this cardholder (needs "Add receipts for others"). */ onBehalfOf?: string };
type One = { expense: Expense };
/** Every decision sends the `updatedAt` the screen saw; the server answers 409 `changed` if it moved since. */
const write = (path: string, body: Record<string, unknown>, seen?: string, method = 'POST') =>
  call<One>(path, { method, body: { ...body, expectedUpdatedAt: seen } });

export const loadMe = () => call<Me>('/me');
/** One part of the opening call: its answer, or why it failed (a part that fails never fails the others). */
export type BootPart<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
type ListAnswer = { expenses: Expense[]; truncated?: boolean };
/**
 * Everything the page needs to open, in one round trip (GET /bootstrap, speed plan phase 1): the login, the period's list,
 * Waiting for me, To do and the two people lists. `null` = that part isn't for this login. An older server has no such route and
 * answers something else: the caller checks the shape and goes back to the separate reads.
 */
export type Bootstrap = {
  me: Me; list: BootPart<ListAnswer>; waiting: BootPart<ListAnswer>; todo: BootPart<ListAnswer> | null;
  cardholders: BootPart<{ holders: { id: string; name: string; active: boolean }[] }> | null; addForHolders: BootPart<{ holders: AddableHolder[] }> | null;
};
export const loadBootstrap = (query: { month?: string; from?: string; to?: string; statementMonth?: string; bank?: string }) => call<Bootstrap>('/bootstrap', { query });
/** 'waiting' and 'todo' are every month (the month is not sent): what waits for the caller, and their own receipts still to finish. */
/** `range` (a custom From–To) replaces `month` when given. */
/** `statement` (Accounting / Admin, 2026-12-11) lists what one bank's statement answers instead, on Expenses and on Waiting for me. */
export const listExpenses = (scope: 'mine' | 'all' | 'waiting' | 'todo', month: string, range?: { from: string; to: string } | null, statement?: StatementScope | null) => {
  const pick = statement && scope !== 'todo' ? { statementMonth: statement.month, ...(statement.issuer ? { bank: statement.issuer } : {}) } : null;
  return call<{ expenses: Expense[]; /** The server stopped at its cap: older receipts are not in this answer. */ truncated?: boolean }>('/expenses', {
    query: scope === 'waiting' || scope === 'todo' ? { scope, ...pick } : pick ? { scope, ...pick } : range ? { scope, from: range.from, to: range.to } : { scope, month }
  });
};
/** Export all: every month for one bank ('amex' | 'encore') or both (''). Needs the Export all switch; `truncated` when the list hit its cap. */
export const listAllExpenses = (bank: string) =>
  call<{ expenses: Expense[]; truncated?: boolean }>('/expenses/export', { query: bank ? { bank } : {} });
/** Export: the period on screen — a month, or a custom From–To (`range` replaces `month`), or a bank's statement (`statement` replaces both) — for one bank or both. The server checks the Export switch and logs it (review S2). */
export const listPeriodForExport = (month: string, bank: string, range?: { from: string; to: string } | null, statement?: StatementScope | null) =>
  call<{ expenses: Expense[]; truncated?: boolean }>('/expenses/export', {
    query: statement ? { statementMonth: statement.month, ...(statement.issuer || bank ? { bank: statement.issuer || bank } : {}) } : { ...(range ? { from: range.from, to: range.to } : { month }), ...(bank ? { bank } : {}) }
  });
/** One receipt by id, for a link that names it (`?receipt=`): 404 when it doesn't exist or isn't the caller's to see. */
export const getExpense = (id: string) => call<One>(`/expenses/${id}`);
export const addExpense =(id: string, body: ExpenseBody) => call<{ expense: Expense; alreadySaved?: boolean; replacedMissing?: string }>('/expenses', { method: 'POST', body: { id, ...body } });
/** `seen`: the `updatedAt` of the receipt as the form opened it; the server answers 409 `changed` if it moved since (review 2026-11-30). */
export const editExpense = (id: string, body: ExpenseBody, seen?: string) => call<{ expense: Expense; replacedMissing?: string }>(`/expenses/${id}`, { method: 'PUT', body: { ...body, expectedUpdatedAt: seen } });
/** "Update the saved one" on a repeat: the saved receipt takes this one's photo, total and category (an approved one is refused). */
export const mergeExpense = (id: string, body: ExpenseBody) => call<{ expense: Expense; replacedMissing?: string }>(`/expenses/${id}/merge`, { method: 'POST', body });
/** A receipt of the holder's close to the charge behind a Missing receipt row (review B2). */
export type NearReceipt = { id: string; date: string; cents: number; merchant: string; status: string; cardLabel: string; hasReceipt: boolean };
export type NearReceipts = { charge: { reference: string; issuer: string; date: string; cents: number; description: string } | null; receipts: NearReceipt[] };
export const nearReceipts = (missingId: string) => call<NearReceipts>(`/expenses/${missingId}/near-receipts`);
/** "This is my receipt": the charge is answered by `receiptId` and the Missing receipt row is voided. */
export const matchReceiptToCharge = (missingId: string, receiptId: string) =>
  call<{ expense: Expense; replacedMissing: string }>(`/expenses/${missingId}/use-receipt`, { method: 'POST', body: { receiptId } });
/** `seen`: the updatedAt the approver was looking at; the server refuses the decision if the receipt changed since. */
export const approveExpense = (id: string, comment: string, seen?: string) => write(`/expenses/${id}/approve`, { comment }, seen);
/** `reason` is a quick pick (SEND_BACK_REASONS); the comment is required only without one (or with Other). */
export const sendBackExpense = (id: string, comment: string, seen?: string, reason = '') => write(`/expenses/${id}/send-back`, { comment, reason }, seen);
/** Delete a receipt for good (Delete receipts); the server keeps a copy with who and why. */
export const deleteExpense = (id: string, reason: string) => call<{ deleted: true; id: string }>(`/expenses/${id}`, { method: 'DELETE', body: { reason } });
export const voidExpense = (id: string, reason: string, seen?: string) => write(`/expenses/${id}/void`, { reason }, seen);
/** Ask the cardholder's branch manager / director or an Admin a question (5–500 characters). */
export const askAboutExpense = (id: string, to: string, question: string, seen?: string) => write(`/expenses/${id}/ask`, { to, question }, seen);
export const withdrawAsk = (id: string, seen?: string) => write(`/expenses/${id}/ask/withdraw`, {}, seen);
/** The person asked answers (2–500 characters); answering approves. */
export const answerAsk = (id: string, answer: string, seen?: string) => write(`/expenses/${id}/answer`, { answer }, seen);
/** Answer without approving: the receipt goes back to Accounting. */
export const returnAsk = (id: string, answer: string, seen?: string) => write(`/expenses/${id}/answer`, { answer, decision: 'return' }, seen);
/** Approved → waiting again, both approvals cleared (5–300 characters). */
export const reopenExpense = (id: string, reason: string, seen?: string) => write(`/expenses/${id}/reopen`, { reason }, seen);
/** Accounting fills in an Admin's own receipt: category, type, customer and note. */
export type DetailsBody = { category: string; subcategory: string; customerId: string; note: string };
export const fillExpenseDetails = (id: string, body: DetailsBody, seen?: string) => write(`/expenses/${id}/details`, body, seen, 'PUT');
/** "No receipt needed": the reason (a name from the list), what was said for it, and the category fields the receipt would have asked for. */
export type NoReceiptBody = DetailsBody & { reason: string; detail: string };
export const markNoReceipt = (id: string, body: NoReceiptBody, seen?: string) => write(`/expenses/${id}/no-receipt`, body, seen);
/** "Require a receipt again": while nobody has approved it. */
export const unmarkNoReceipt = (id: string, seen?: string) => write(`/expenses/${id}/no-receipt/undo`, {}, seen);
/** "Charge changed, please verify": take the bank's day and total (a changed total takes back the approvals). */
export const acceptChargeChange = (id: string, seen?: string) => write(`/expenses/${id}/charge-change/accept`, {}, seen);
/** "Charge changed, please verify": it isn't this charge — the receipt is let go and the charge is a Missing receipt again. */
export const releaseChargeChange = (id: string, seen?: string) => write(`/expenses/${id}/charge-change/release`, {}, seen);
export const noReceiptReasons = () => call<{ reasons: NoReceiptReasonItem[] }>('/no-receipt-reasons');
/** The list the form picks from (a stable function, so the form loads it once). */
export const loadNoReceiptReasons = () => noReceiptReasons().then((r) => r.reasons);
export const addNoReceiptReason = (body: { label: string; needsDetail: boolean }) => call<{ reason: NoReceiptReasonItem }>('/no-receipt-reasons', { method: 'POST', body });
export const changeNoReceiptReason = (id: string, body: { label?: string; needsDetail?: boolean; active?: boolean }) => call<{ reason: NoReceiptReasonItem }>(`/no-receipt-reasons/${id}`, { method: 'PUT', body });
export const reorderNoReceiptReasons = (ids: string[]) => call<{ reasons: NoReceiptReasonItem[] }>('/no-receipt-reasons/reorder', { method: 'PATCH', body: { ids } });
export const askTargets = (id: string) => call<{ people: AskTarget[] }>(`/expenses/${id}/ask-targets`);
/** The hourly Missing-receipt reminders' switch (Manage cards). */
export const getAutoReminders = () => call<{ on: boolean }>('/auto-reminders');
export const setAutoReminders = (on: boolean) => call<{ on: boolean }>('/auto-reminders', { method: 'PUT', body: { on } });
/** Send reminder… about one receipt or several (src/routes/cardReceiptReminders.ts). */
export const remindExpenses = (body: RemindBody) => call<RemindResult>('/expenses/remind', { method: 'POST', body });
/**
 * Stores a photo / PDF. `hash` is its fingerprint (receiptFingerprint.ts) and `except` the receipt being edited: the answer's
 * `duplicate` is a receipt that already has this file (src/utils/receiptFile.ts), a warning only.
 */
export type UploadOptions = { hash?: string; except?: string; /** Stops the upload (Cancel, or the form's time limit). */ signal?: AbortSignal };
export type UploadResult = { url: string; duplicate?: PhotoDuplicate | null };
export const uploadReceipt = async (data: string, opts: UploadOptions = {}) =>
  // A big PDF goes to S3 first and the body names it (src/api/stagedUpload.ts); anything else is the data URL as before.
  call<UploadResult>('/attachments', { method: 'POST', ...(opts.signal ? { signal: opts.signal } : {}), rawBody: await dataUrlBody(data, 'receipt', { ...(opts.hash ? { hash: opts.hash } : {}), ...(opts.except ? { except: opts.except } : {}) }) });
/** What Claude read off an uploaded receipt (src/routes/cardReceiptScan.ts). Throws (status 503) when reading isn't set up. */
/** One file, or several of one payment read together (the answer is for the whole payment). */
/** `{ data }`: the photo itself, sent while it uploads so the reading doesn't wait for the upload (canReadFromPhone). */
export type ScanWhat = string | readonly string[] | { data: string };
export const scanReceipt = (what: ScanWhat) =>
  call<{ scan: ReceiptScan }>('/scan', { method: 'POST', body: typeof what === 'string' ? { url: what } : 'data' in what ? { data: what.data } : { urls: what } });

let lastWarm = 0;
/**
 * Wakes the receipt reader (its own server function, usually asleep) when Add receipt opens, so the first reading doesn't
 * wait for it to start. At most every WARM_READER_EVERY_MS; never throws, answers nothing.
 */
export const warmReader = (now = Date.now()): void => {
  if (now - lastWarm < WARM_READER_EVERY_MS) return;
  lastWarm = now;
  call('/scan/warm').catch(() => {});
};
/** Tests only: forget the last wake-up. */
export const resetWarmReader = () => { lastWarm = 0; };

/** Each merchant's usual category for the caller (src/utils/merchantCategory.ts): the Add receipt form starts a known merchant on it. */
export const usualCategories = () => call<{ usual: UsualCategory[] }>('/usual-categories');

export const listCategories = () => call<{ categories: Category[] }>('/categories');
export const addCategory = (body: Pick<Category, 'label' | 'fields'> & { subcategories?: unknown[] }) => call<{ category: Category }>('/categories', { method: 'POST', body });
export const editCategory = (id: string, body: Partial<Pick<Category, 'label' | 'fields' | 'active'>> & { subcategories?: unknown[] }) => call<{ category: Category }>(`/categories/${id}`, { method: 'PUT', body });
export const reorderCategories = (ids: string[]) => call<{ categories: Category[] }>('/categories/reorder', { method: 'PATCH', body: { ids } });
export const categoryUses = (id: string) => call<{ uses: number }>(`/categories/${id}/uses`);
export const deleteCategory = (id: string, replaceWith?: string) => call<{ deleted: boolean; moved: number; hidden?: boolean; kept?: number }>(`/categories/${id}`, { method: 'DELETE', body: replaceWith ? { replaceWith } : {} });

/** Everyone with a card in the caller's view (View all → all, View branch → their team). */
export const listCardholders = () => call<{ holders: { id: string; name: string; active: boolean }[] }>('/cardholders');
export const listCards = () => call<{ cards: Card[]; people: Person[] }>('/cards');
export const addCard = (body: Pick<Card, 'userId' | 'label' | 'issuer' | 'lastDigits' | 'amexName' | 'location'>) => call<{ card: Card }>('/cards', { method: 'POST', body });
export const deleteCard = (id: string) => call<{ deleted: true }>(`/cards/${id}`, { method: 'DELETE' });
export const editCard = (id: string, body: Partial<Pick<Card, 'userId' | 'label' | 'issuer' | 'lastDigits' | 'amexName' | 'location' | 'active'>>) => call<{ card: Card }>(`/cards/${id}`, { method: 'PUT', body });
/** Who each group would reach, so the form can name them before anything is sent. */
export const remindPreview = (ids: string[]) => call<RemindPreview>('/expenses/remind/preview', { method: 'POST', body: { ids } });
/** Who may be added to a reminder by hand ("Add someone"). */
export const remindPeople = () => call<{ people: RemindPerson[] }>('/expenses/remind/people');
/** Who a receipt can be added for, with their cards. */
export const getAddForHolders = () => call<{ holders: AddableHolder[] }>('/add-for-holders');

// ── Download receipts for audit (2026-12-09; src/utils/receiptAudit.ts) ─────
export type AuditChoiceBody = { from: string; to: string; bank: '' | 'amex' | 'encore'; includeVoided: boolean };
export type AuditPreview = { receipts: number; files: number; bytes: number; noFile: number; parts: number };
export type AuditPartView = { n: number; name: string; files: number; bytes: number; done: boolean };
export type AuditView = {
  id: string; from: string; to: string; bank: '' | 'amex' | 'encore'; includeVoided: boolean;
  status: 'queued' | 'working' | 'ready' | 'failed' | 'expired';
  parts: AuditPartView[]; totalFiles: number; totalBytes: number; doneFiles: number; error: string;
  createdAt: string; readyAt: string | null; expiresAt: string | null;
};
export const previewAudit = (body: AuditChoiceBody) => call<AuditPreview>('/audits/preview', { method: 'POST', body });
export const startAuditDownload = (body: AuditChoiceBody) => call<{ audit: AuditView; receipts: number; noFile: number }>('/audits', { method: 'POST', body });
export const listAudits = () => call<{ audits: AuditView[] }>('/audits');
export const getAudit = (id: string) => call<{ audit: AuditView }>(`/audits/${id}`);
export const auditPartLink = (id: string, n: number) => call<{ url: string; name: string }>(`/audits/${id}/parts/${n}/link`);
