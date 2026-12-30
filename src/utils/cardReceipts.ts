/**
 * Credit Card Receipts (Accounting, 2026-11-05): company-card expenses, one
 * per receipt, uploaded by the cardholder right after paying. Design and the
 * owner's calls: the claude.ai artifacts **Credit Card Receipts Architecture**
 * (https://claude.ai/artifact/64fQdQpmprHrsVuMbnBYDh) and **Credit Card
 * Receipts UX** (https://claude.ai/artifact/CjnEH4QoPTtBwKt7hWYEvC).
 *
 * Shared by the server (src/routes/cardReceipts.ts) and the screens
 * (src/features/cardReceipts/). The owner's rules:
 *   - One card per person. An expense belongs to the person who uploads it and
 *     their card — never to a name or digits printed on the receipt.
 *   - Every expense needs a receipt (or a lost-receipt reason) and a category;
 *     a category may also require the customer and / or a note.
 *   - Someone above the cardholder approves: each role lists the roles whose
 *     receipts it approves (Roles & Permissions), from any branch. Nobody
 *     approves their own. A lost receipt needs the approver's comment.
 *   - The branch is the cardholder's home location, saved on the expense.
 *   - Amounts are whole cents. An expense is voided with a reason, never deleted.
 */
import { isDay } from './paymentsReceived.ts';
import { statementKindLabel } from './statementRows.ts';
import { DEFAULT_SECOND_APPROVAL_CENTS, meetsLimit } from './secondApprovalLimit.ts';

export const CARD_RECEIPTS = Object.freeze({
  /** Upload your own receipts and see your own expenses. */
  USE: 'use_card_receipts',
  VIEW_ALL: 'view_all_card_receipts',
  /** Everyone on the caller's team, by the rep's branch (src/utils/teamScope.ts), like Visits → View branch. */
  VIEW_BRANCH: 'view_branch_card_receipts',
  APPROVE: 'approve_card_receipts',
  /**
   * Who gives which approval is data, never a role name (owner, 2026-12-18; src/utils/receiptApproval.ts). Each of these needs
   * Approve on top. Seeded once onto the roles that did it by name (startupSeeds.ts); an admin moves them under Users & Roles.
   *
   * The Accounting approval, plus Ask, Send back, Reopen and filling in a receipt nobody uploaded; sees the receipts of roles
   * marked private; reminds anyone.
   */
  APPROVE_ACCOUNTING: 'approve_receipts_accounting',
  /** The second approval ($150+) of a receipt from someone at one of their own branches (a branch manager / director). */
  APPROVE_SECOND_BRANCH: 'approve_receipts_second_branch',
  /** The second approval of any receipt, from any branch (an Admin); an Admin's approval fills the second one first. */
  APPROVE_SECOND_ANY: 'approve_receipts_second_any',
  /**
   * This role's own receipts are private: only people with the Accounting approval and the cardholder see them, they need no
   * second approval and are never "Missing receipt" (what an Admin's receipts were).
   */
  OWN_RECEIPTS_PRIVATE: 'own_card_receipts_private',
  /** Download the list on screen (the month, the filters) to Excel. */
  EXPORT: 'export_card_receipts',
  /** Download every month at once, for one bank or both (2026-11-23). Nobody holds it until an admin ticks it. */
  EXPORT_ALL: 'export_all_card_receipts',
  MANAGE_CARDS: 'manage_company_cards',
  /**
   * The Cards tab (owner, 2026-12-12: "make statements and cards a button, whoever has that button can see them"): its own switch,
   * so View all no longer opens it. Manage cards includes it. Given once to every role holding Manage cards (ACTION_MIGRATIONS).
   */
  VIEW_CARDS: 'view_company_cards',
  /**
   * Send a reminder about one receipt or several (2026-11-23, src/utils/receiptReminders.ts): Accounting and Admins
   * for anyone, managers / directors for their team. Given once to every role holding Approve (ACTION_MIGRATIONS).
   */
  REMIND: 'send_receipt_reminders',
  /**
   * Add a receipt on a cardholder's behalf (2026-11-23): saved to their card and owned by them, the history says who added it.
   * Nobody holds it until an admin ticks it (Admins hold every key).
   */
  ADD_FOR_OTHERS: 'add_receipts_for_others',
  /**
   * Add several receipts at once for one cardholder (2026-11-24, src/utils/receiptBatch.ts): each is still its own
   * expense. Used together with ADD_FOR_OTHERS. Admins hold it; nobody else until an admin ticks it (Accounting).
   */
  ADD_SEVERAL: 'add_several_card_receipts',
  /**
   * Edit any receipt, whoever's it is and whatever its state except voided (2026-11-24, owner: Accounting). A waiting or approved
   * receipt keeps its status and approvals; the history says who changed what. Nobody holds it until an admin ticks it.
   */
  EDIT_ANY: 'edit_any_card_receipt',
  /** Void any receipt, whoever's it is, approved ones too; a charge on a bank statement still can't be voided. */
  VOID_ANY: 'void_any_card_receipt',
  /** Delete a receipt for good (a copy is kept, with who and why). Admins hold it; nobody else until an admin ticks it. */
  DELETE: 'delete_card_receipts',
  /**
   * Mark a charge "No receipt needed" (2026-12-11, src/utils/noReceipt.ts): a recurring subscription, an auto-pay. Hidden from
   * everyone without it. Admins hold it; nobody else until an admin ticks it (Accounting).
   */
  MARK_NO_RECEIPT: 'mark_no_receipt',
  /** Upload Amex's activity export and see every charge matched to a receipt (src/utils/amexStatement.ts). */
  STATEMENTS: 'check_amex_statements',
  CATEGORY_ADD: 'add_receipt_categories',
  CATEGORY_EDIT: 'edit_receipt_categories',
  CATEGORY_REORDER: 'reorder_receipt_categories',
  CATEGORY_DELETE: 'delete_receipt_categories'
});
export const ALL_CARD_RECEIPT_PERMISSIONS = Object.freeze(Object.values(CARD_RECEIPTS));
export const CATEGORY_PERMISSIONS = Object.freeze([
  CARD_RECEIPTS.CATEGORY_ADD, CARD_RECEIPTS.CATEGORY_EDIT, CARD_RECEIPTS.CATEGORY_REORDER, CARD_RECEIPTS.CATEGORY_DELETE
]);
/** What opens the Credit Card Receipts page. */
export const PAGE_PERMISSIONS = Object.freeze([
  CARD_RECEIPTS.USE, CARD_RECEIPTS.VIEW_ALL, CARD_RECEIPTS.VIEW_BRANCH, CARD_RECEIPTS.APPROVE, CARD_RECEIPTS.MANAGE_CARDS, CARD_RECEIPTS.VIEW_CARDS, CARD_RECEIPTS.STATEMENTS
]);

/** Every role that manages cards sees the Cards tab, once (startupSeeds.ts ACTION_MIGRATIONS). */
export const VIEW_CARDS_MIGRATION = Object.freeze([{ from: CARD_RECEIPTS.MANAGE_CARDS, grant: [CARD_RECEIPTS.VIEW_CARDS] }]);

type PermUser = { permissions?: readonly string[] | null } | null | undefined;
export const can = (user: PermUser, perm: string) => Boolean(user?.permissions?.includes(perm));
export const canOpenReceipts = (user: PermUser) => PAGE_PERMISSIONS.some((p) => can(user, p));
export const canOpenCategories = (user: PermUser) => CATEGORY_PERMISSIONS.some((p) => can(user, p));

// ── Statuses ────────────────────────────────────────────────────────────────

export const STATUSES = Object.freeze([
  { key: 'missing', label: 'Missing receipt', colour: 'miss' },
  { key: 'draft', label: 'Draft', colour: 'draft' },
  { key: 'waiting', label: 'Waiting for approval', colour: 'wait' },
  { key: 'sent_back', label: 'Sent back', colour: 'back' },
  { key: 'approved', label: 'Approved', colour: 'ok' }
] as const);
export type StatusKey = typeof STATUSES[number]['key'];
export const statusOf = (key: string) => STATUSES.find((s) => s.key === key);
export const STATUS_KEYS: readonly string[] = STATUSES.map((s) => s.key);
/**
 * What the Status filters offer, on Expenses and on Statements (owner, 2026-12-11): there are no drafts any more (a receipt is
 * sent complete or not saved, 2026-11-26), so Draft is not a choice. An old draft row still reads Draft and shows under every status.
 */
export const FILTER_STATUSES = STATUSES.filter((s) => s.key !== 'draft');
export const FILTER_STATUS_KEYS: readonly string[] = FILTER_STATUSES.map((s) => s.key);

// ── Categories ──────────────────────────────────────────────────────────────

/**
 * What a category asks for on every receipt (2026-11-23, owner): the customer, a **note** (required), and whether it
 * can be marked recurring. "Who attended" and "Business purpose" were removed from the categories — receipts that
 * already carry them keep them (the drawer and the Excel still show them), nothing asks for them any more.
 */
export type CategoryFields = { customer: boolean; note: boolean; recurring: boolean };
/**
 * A type under a category (owner, 2026-11-20): Gas → Car / Truck / Van / Forklift, Food → Travel Lunch / Customer
 * Lunch / Office Team Lunch. Managers add, rename, hide and reorder them in Admin; `name` is what expenses store and
 * never changes; one shown type is the default (the form pre-selects it); a type may ask for more than its category.
 */
export type SubcategoryLike = { name: string; label: string; active?: boolean; isDefault?: boolean; fields?: Partial<CategoryFields> | null };
export type CategoryLike = {
  name: string; label: string; active?: boolean; fields?: Partial<CategoryFields> | null; subcategories?: readonly SubcategoryLike[] | null;
};
export const NO_FIELDS: CategoryFields = { customer: false, note: false, recurring: false };
/** What a receipt under this category — and its type, when it has one — asks for: the category's asks plus the type's. */
export const fieldsOf = (category: CategoryLike | null | undefined, subcategory = ''): CategoryFields => {
  const own = category?.fields || {};
  const base: CategoryFields = { customer: own.customer === true, note: own.note === true, recurring: own.recurring === true };
  const sub = subcategory ? (category?.subcategories || []).find((s) => s.name === subcategory)?.fields : null;
  return sub
    ? { customer: base.customer || sub.customer === true, note: base.note || sub.note === true, recurring: base.recurring || sub.recurring === true }
    : base;
};
/** The types a new receipt may pick (hidden ones stay valid on the receipts that have them). */
export const shownSubs = (category: CategoryLike | null | undefined): readonly SubcategoryLike[] => (category?.subcategories || []).filter((s) => s.active !== false);
/** The type the form starts on: the one marked default, else the first shown. */
export const defaultSubOf = (category: CategoryLike | null | undefined): SubcategoryLike | undefined => {
  const shown = shownSubs(category);
  return shown.find((s) => s.isDefault) || shown[0];
};
export const subLabel = (category: CategoryLike | null | undefined, name: string) =>
  name ? (category?.subcategories || []).find((s) => s.name === name)?.label || name.replace(/_/g, ' ') : '';

export type StartingCategory = { label: string; fields?: Partial<CategoryFields>; subcategories?: readonly { label: string; fields?: Partial<CategoryFields> }[] };
/** Seeded once into an empty list (owner's examples, plus the sample receipts' Fuel / Parking / Software). Types are added in Admin. */
export const STARTING_CATEGORIES: readonly StartingCategory[] = [
  { label: 'Travel Lunch' },
  { label: 'Customer Lunch', fields: { customer: true } },
  { label: 'Office Supplies' },
  { label: 'Fuel' },
  { label: 'Parking' },
  { label: 'Software & Subscriptions', fields: { recurring: true } }
];

/** The stored key of a new category: its label, lower case, words joined by "_". Never changes after. */
export const categoryKey = (label: string) =>
  String(label || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

/** A starting category as the stored record's types: the first is the default. */
export const startingSubcategories = (c: StartingCategory) => (c.subcategories || []).map((s, i) => ({
  name: categoryKey(s.label), label: s.label, active: true, isDefault: i === 0, fields: { ...NO_FIELDS, ...(s.fields || {}) }
}));

const MAX_SUBCATEGORIES = 20;
/**
 * The types a manager sent for one category, cleaned. An existing type keeps its stored `name` (only a name already on
 * `current` is believed); a new one gets a key from its label. Labels are unique within the category; one shown type is
 * the default (the one flagged, else the first). Never deleted, only hidden: receipts keep their type.
 */
export function cleanSubcategories(raw: unknown, current: readonly SubcategoryLike[] = []) {
  const problems: Record<string, string> = {};
  const list = Array.isArray(raw) ? raw.slice(0, MAX_SUBCATEGORIES) : [];
  const known = new Set(current.map((s) => s.name));
  const used = new Set<string>();
  const labels = new Set<string>();
  const out: { name: string; label: string; active: boolean; isDefault: boolean; fields: CategoryFields }[] = [];
  for (const item of list) {
    const r = (item || {}) as Record<string, unknown>;
    const label = String(r.label ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!label) { problems.subcategories = 'Every type needs a name'; continue; }
    if (labels.has(label.toLowerCase())) { problems.subcategories = `"${label}" is on the list twice`; continue; }
    labels.add(label.toLowerCase());
    let name = typeof r.name === 'string' && known.has(r.name) && !used.has(r.name) ? r.name : '';
    if (!name) {
      const key = categoryKey(label) || 'type';
      name = key;
      for (let n = 2; used.has(name) || known.has(name); n += 1) name = `${key}_${n}`;
    }
    used.add(name);
    const f = (r.fields || {}) as Record<string, unknown>;
    out.push({
      name, label, active: r.active !== false, isDefault: r.isDefault === true,
      fields: { customer: f.customer === true, note: f.note === true, recurring: f.recurring === true }
    });
  }
  const chosen = out.filter((s) => s.active).find((s) => s.isDefault) || out.find((s) => s.active);
  for (const s of out) s.isDefault = s === chosen;
  return { value: out, problems };
}

export function cleanCategory(body: Record<string, unknown>, others: readonly { label: string; _id?: unknown }[], id?: string, current: readonly SubcategoryLike[] = []) {
  const label = String(body.label ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const problems: Record<string, string> = {};
  if (!label) problems.label = 'Enter a name';
  else if (others.some((o) => String(o._id) !== String(id) && o.label.toLowerCase() === label.toLowerCase())) problems.label = 'That name is already on the list';
  const f = (body.fields || {}) as Record<string, unknown>;
  const fields: CategoryFields = { customer: f.customer === true, note: f.note === true, recurring: f.recurring === true };
  // Types not sent (a hide / show toggle) stay as they are.
  const subs = body.subcategories === undefined
    ? { value: current.map((s) => ({ name: s.name, label: s.label, active: s.active !== false, isDefault: s.isDefault === true, fields: { ...NO_FIELDS, ...(s.fields || {}) } })), problems: {} as Record<string, string> }
    : cleanSubcategories(body.subcategories, current);
  Object.assign(problems, subs.problems);
  return Object.keys(problems).length ? { problems } : { value: { label, fields, subcategories: subs.value }, problems };
}

// ── Money and dates ─────────────────────────────────────────────────────────

/** "$1,250.50", "14.32", "" → cents (null when blank, NaN when not a sum of money). Never negative. */
export function parseCents(typed: unknown): number | null {
  const raw = String(typed ?? '').trim();
  if (!raw) return null;
  // Whole format first: one optional leading $, then digits (grouped by commas in threes, or none), then up to 2 decimals.
  // "12,34", "1 2.34" and "1$2.34" are refused rather than read as a different amount.
  if (!/^\$?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{0,2})?$/.test(raw)) return Number.NaN;
  const text = raw.replace(/[$,\s]/g, '');
  const cents = Math.round(Number(text) * 100);
  return cents > 10_000_000 ? Number.NaN : cents;
}
/**
 * At or above the receipt's second-approval limit (owner, 2026-11-23; per role since 2026-12-26, src/utils/secondApprovalLimit.ts):
 * marked gold, and it needs a second approval (src/utils/receiptApproval.ts, `needsSecondApproval` — the same line). The limit
 * is the one the server sends on the receipt (`secondLimitCents`); $150.00 when none is given.
 */
export const BIG_RECEIPT_CENTS = DEFAULT_SECOND_APPROVAL_CENTS;
export const isBigReceipt = (cents: number | null | undefined, limitCents: unknown = DEFAULT_SECOND_APPROVAL_CENTS) => meetsLimit(cents, limitCents);
export const centsText = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2));
export const formatMoney = (cents: number) =>
  `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Subtotal + fees + tax + tip against the total (2026-11-24, owner: warn when they don't add up; Fees added 2026-11-26 —
 * a delivery app's delivery charge and service fee made every such receipt warn). Only checked once a subtotal is
 * there; a missing fees, tax or tip counts as 0. A warning only: the total is what the card was charged, and a receipt
 * can carry a discount the bill details don't list. Null when they add up (or there is nothing to check).
 */
export function billMismatch(bill: { cents: number | null | undefined; subtotalCents?: number | null; feesCents?: number | null; taxCents?: number | null; tipCents?: number | null }) {
  const whole = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
  const total = whole(bill.cents);
  const subtotal = whole(bill.subtotalCents);
  if (total == null || subtotal == null) return null;
  const sum = subtotal + (whole(bill.feesCents) ?? 0) + (whole(bill.taxCents) ?? 0) + (whole(bill.tipCents) ?? 0);
  return sum === total ? null : { sum, total };
}

/** The bill details as typed (Add / Edit receipt) → billMismatch; a field that isn't money yet is left out of the check. */
export function typedBillMismatch(v: { total: string; subtotal: string; fees?: string; tax: string; tip: string }) {
  const cents = (t: string) => { const c = parseCents(t); return c == null || Number.isNaN(c) ? null : c; };
  return billMismatch({ cents: cents(v.total), subtotalCents: cents(v.subtotal), feesCents: cents(v.fees ?? ''), taxCents: cents(v.tax), tipCents: cents(v.tip) });
}

/** "Subtotal, fees, tax and tip add up to $41.20, not the total of $43.20. Check them." */
export const billMismatchLine = (m: { sum: number; total: number } | null) =>
  m ? `Subtotal, fees, tax and tip add up to ${formatMoney(m.sum)}, not the total of ${formatMoney(m.total)}. Check them.` : '';

export const isMonth = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const monthOf = (day: string) => day.slice(0, 7);
export const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
/** Longest custom date range the list answers (a year; a month is ~1,000 charges). */
export const MAX_RANGE_DAYS = 366;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
/** What is wrong with a custom From–To range, or '' when it is fine. Both days are required. */
export const rangeProblem = (from: unknown, to: unknown): string => {
  if (!isDay(from) || !isDay(to)) return 'Choose both days.';
  if (from > to) return 'The start day is after the end day.';
  if (dayNumber(to) - dayNumber(from) + 1 > MAX_RANGE_DAYS) return 'Choose at most a year at a time.';
  return '';
};
/** Whether a receipt's day falls in a custom range (both ends included). */
export const inRange = (day: string, from: string, to: string) => day >= from && day <= to;
/** "Nov 1, 2026": a day in the short form the range fields show. */
export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** "Oct 3 – Oct 20, 2026" (the year once when both ends share it). */
export const rangeLabel = (from: string, to: string) => {
  const part = (d: string, year: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return from.slice(0, 4) === to.slice(0, 4) ? `${part(from, false)} – ${part(to, true)}` : `${part(from, true)} – ${part(to, true)}`;
};
/** 2026-10-03 → 10-03-2026, the card log's format. */
export const usDate = (day: string) => (isDay(day) ? `${day.slice(5, 7)}-${day.slice(8, 10)}-${day.slice(0, 4)}` : day);

// ── Cards ───────────────────────────────────────────────────────────────────

export const ISSUERS = Object.freeze([{ key: 'amex', label: 'American Express' }, { key: 'encore', label: 'Encore' }, { key: 'other', label: 'Other card' }]);
/** The short bank name on the screen and in the Excel's Bank column. */
export const issuerName = (issuer: string) => (issuer === 'encore' ? 'Encore' : issuer === 'other' ? 'Other card' : 'Amex');
/** The Bank filter's choices (the Expenses list and its Excel); '' = every bank. */
export const BANK_FILTERS = Object.freeze([{ key: 'amex', label: 'Amex' }, { key: 'encore', label: 'Encore' }]);
/** Does an expense's card belong to the bank picked ('' = any)? An expense with no bank known is Amex's, the original card. */
export const onBank = (e: { issuer?: string }, bank: string) => !bank || (e.issuer || 'amex') === bank;
/** The card ID accounting already uses: first 4 letters of the name + the last 5 digits (MARU92069). */
export const suggestCardLabel = (name: string, digits: string) =>
  `${String(name || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4)}${String(digits || '').replace(/\D/g, '').slice(-5)}`;

/** `allowUnassigned`: a card with no holder yet (set up from the Amex check) may be saved without one, e.g. to deactivate it. */
export function cleanCard(body: Record<string, unknown>, { allowUnassigned = false }: { allowUnassigned?: boolean } = {}) {
  const problems: Record<string, string> = {};
  const userId = String(body.userId ?? '').trim();
  const issuer = body.issuer === 'other' ? 'other' : body.issuer === 'encore' ? 'encore' : 'amex';
  const lastDigits = String(body.lastDigits ?? '').replace(/\D/g, '');
  const label = String(body.label ?? '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 20);
  // The name as Amex prints it, upper case and single-spaced; blank is fine.
  const amexName = String(body.amexName ?? '').trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 120);
  const location = String(body.location ?? '').trim().slice(0, 80);
  if (!userId && !allowUnassigned) problems.userId = 'Choose the cardholder';
  if (!/^\d{4,5}$/.test(lastDigits)) problems.lastDigits = 'Enter the last 4 or 5 digits';
  if (!/^[A-Z0-9-]{3,20}$/.test(label)) problems.label = 'Enter the card ID, e.g. MARU92069';
  return Object.keys(problems).length ? { problems } : { value: { userId, issuer, lastDigits, label, amexName, location }, problems };
}

// ── Expenses ────────────────────────────────────────────────────────────────

export type ExpenseInput = {
  date: string; merchant: string; total: string; subtotal?: string; fees?: string; tax?: string; tip?: string;
  category: string; subcategory?: string; customerId?: string; customerName?: string; attendees?: string[]; purpose?: string;
  note?: string; recurring?: boolean; receiptUrl?: string;
  /** The other files for the same payment (a second invoice, the back of a receipt): addresses only, after `receiptUrl`. */
  moreReceipts?: string[];
  lostReason?: string;
};
export type CleanExpense = {
  date: string; merchant: string; cents: number; subtotalCents: number | null; feesCents: number | null; taxCents: number | null; tipCents: number | null;
  category: string; subcategory: string; customerId: string; customerName: string; attendees: string[]; purpose: string; note: string;
  recurring: boolean; receiptUrl: string; moreReceipts: string[]; lostReason: string;
};

/**
 * One payment can have several files — two or three invoices, both sides of a receipt (2026-11-30). The first is
 * `receiptUrl` (everything that asks "has a receipt?" still reads only that); the others are `moreReceipts`. At most
 * this many in all.
 */
export const MAX_RECEIPT_FILES = 5;
/** An extra file as stored: its address and the SHA-256 kept for the same-photo warning ('' = not known). */
export type StoredReceiptFile = { url: string; hash: string };
/** The stored list of either database, read tolerantly (an address alone is fine, nothing else is kept). */
export const storedReceiptFiles = (raw: unknown): StoredReceiptFile[] => (Array.isArray(raw) ? raw : [])
  .map((f): StoredReceiptFile => (typeof f === 'string' ? { url: f, hash: '' } : { url: String(f?.url ?? ''), hash: String(f?.hash ?? '') }))
  .filter((f) => f.url);
/** Every file of an expense, the first first. */
export const receiptFilesOf = (e: { receiptUrl?: string | null; moreReceipts?: readonly string[] | null }): string[] =>
  [e.receiptUrl || '', ...(e.moreReceipts || [])].filter(Boolean);
export type ExpenseProblems = Partial<Record<'date' | 'merchant' | 'total' | 'subtotal' | 'fees' | 'tax' | 'tip' | 'category' | 'subcategory' | 'customer' | 'note' | 'receipt' | 'lostReason' | 'card', string>>;

const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const isReceiptUrl = (v: string) => /^https:\/\//.test(v) || v.startsWith('/uploads/') || Boolean(privateReceiptNameOf(v));

/**
 * What a save may write, and what's wrong with it. `problems` is what is wrong
 * with what was typed; `missing` is what a receipt still lacks (receipt or lost
 * reason, category and its extra fields). Both must be empty to save: there are no
 * drafts since 2026-11-26 (the routes refuse a save with anything in `missing`).
 */
/** A lost-receipt reason has to say something (review B11, 2026-11-24): one letter was enough to send a receipt on. */
export const LOST_REASON_MIN = 10;

export function cleanExpense(body: Partial<ExpenseInput> & Record<string, unknown>, { today, categories, currentSubcategory = '', currentLostReason = '', currentDate = '', refund = false }: {
  today: string; categories: readonly CategoryLike[]; currentCategory?: string; currentSubcategory?: string; currentLostReason?: string;
  /** The day the saved receipt already carries: it is never refused for being old, only a day that is new or changed (OLDEST_DAYS). */
  currentDate?: string;
  /** The row is a statement refund, saved negative: its total may be typed with or without a minus and is stored negative (like a Return on Payments). */
  refund?: boolean;
}): { value?: CleanExpense; problems: ExpenseProblems; missing: ExpenseProblems } {
  const problems: ExpenseProblems = {};
  // The whole string must be a day: cutting it to 10 characters turned "2026-11-05garbage" into a real date.
  const date = String(body.date ?? '').trim();
  if (!isDay(date)) problems.date = 'Choose the day you paid';
  else if (date > nextDay(today)) problems.date = 'That day hasn’t happened yet';
  else if (date !== currentDate && date < oldestDay(today)) problems.date = 'That day is over a year ago. Check the year';
  const merchant = text(body.merchant, 80);
  if (!merchant) problems.merchant = 'Enter where you paid';
  // A refund row's total is shown with its minus (−111.71); the size is what is checked, and it stays negative.
  const typedTotal = refund ? String(body.total ?? '').replace(/^\s*[-−]\s*/, '') : body.total;
  const size = parseCents(typedTotal);
  const cents = size != null && Number.isFinite(size) && refund ? -size : size;
  if (cents == null) problems.total = 'Enter the total';
  else if (!Number.isFinite(cents) || (refund ? cents >= 0 : cents <= 0)) problems.total = refund ? 'Enter the amount returned, like 14.32' : 'Enter an amount like 14.32';
  const optional = (key: 'subtotal' | 'fees' | 'tax' | 'tip') => {
    const c = parseCents(body[key]);
    if (c != null && !Number.isFinite(c)) problems[key] = 'Enter an amount like 1.35';
    return c != null && Number.isFinite(c) ? c : null;
  };
  const subtotalCents = optional('subtotal');
  const feesCents = optional('fees');
  const taxCents = optional('tax');
  const tipCents = optional('tip');

  const categoryName = text(body.category, 60);
  const category = categories.find((c) => c.name === categoryName);
  if (categoryName && !category) problems.category = 'That category is no longer on the list';
  // The type under it: one of the category's own; a hidden one only where the expense already has it.
  const subName = text(body.subcategory, 60);
  let subcategory = '';
  if (category && subName && (category.subcategories || []).length) {
    const found = (category.subcategories || []).find((s) => s.name === subName);
    if (!found || (found.active === false && subName !== currentSubcategory)) problems.subcategory = 'That type is no longer on the list';
    else subcategory = found.name;
  }

  const receiptUrl = text(body.receiptUrl, 500);
  if (receiptUrl && !isReceiptUrl(receiptUrl)) problems.receipt = 'Upload the receipt again';
  // The other files: only with a first one, each a file this app stored, none twice, and the total within the cap.
  const sentMore = Array.isArray(body.moreReceipts) ? body.moreReceipts : [];
  const moreReceipts: string[] = [];
  if (receiptUrl) {
    for (const raw of sentMore) {
      const url = text(raw, 500);
      if (!url || url === receiptUrl || moreReceipts.includes(url)) continue;
      if (!isReceiptUrl(url)) { problems.receipt = 'Upload the receipt again'; break; }
      moreReceipts.push(url);
    }
    if (moreReceipts.length + 1 > MAX_RECEIPT_FILES) problems.receipt = `A receipt can have up to ${MAX_RECEIPT_FILES} files`;
  }
  const lostReason = receiptUrl ? '' : text(body.lostReason, 500);
  // A reason saved before the minimum may stay as it is; a new or changed one must say something.
  if (lostReason && lostReason.length < LOST_REASON_MIN && lostReason !== currentLostReason) problems.lostReason = `Say a little more (at least ${LOST_REASON_MIN} characters)`;
  const attendees = (Array.isArray(body.attendees) ? body.attendees : [])
    .map((a) => text(a, 80)).filter(Boolean).slice(0, 30);
  const fields = fieldsOf(category, subcategory);
  const value: CleanExpense = {
    date, merchant, cents: Number(cents), subtotalCents, feesCents, taxCents, tipCents,
    category: category ? category.name : '', subcategory,
    customerId: fields.customer ? text(body.customerId, 40) : '',
    customerName: fields.customer ? text(body.customerName, 120) : '',
    // Kept as sent: older receipts carry who attended / a purpose; nothing asks for them any more.
    attendees,
    purpose: text(body.purpose, 500),
    note: text(body.note, 500),
    recurring: fields.recurring ? body.recurring === true : false,
    receiptUrl, moreReceipts, lostReason
  };
  const missing = missingFor(value, category);
  return Object.keys(problems).length ? { problems, missing } : { value, problems, missing };
}

const shiftDay = (day: string, by: number) => {
  if (!isDay(day)) return day;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};
const nextDay = (day: string) => shiftDay(day, 1);

/**
 * How far back a new or changed day may go (2026-12-18, my default — owner unanswered): a day typed or picked for a receipt is no
 * more than a year before the branch's today, so a slip like 2016 or 2025 for 2026 is caught where it is made. A day the saved
 * receipt already carries is never refused (`currentDate`), so an old receipt or statement row stays editable.
 */
export const OLDEST_DAYS = 366;
export const oldestDay = (today: string) => shiftDay(today, -OLDEST_DAYS);
/** The first day a picker offers: a year back, or the saved receipt's own day when that is older. */
export const earliestDay = (today: string, current = '') => (isDay(current) && current < oldestDay(today) ? current : oldestDay(today));

/** What still stops an expense going to the approver. Empty = complete. */
export function missingFor(e: Pick<CleanExpense, 'receiptUrl' | 'lostReason' | 'category' | 'customerId' | 'note'> & { subcategory?: string }, category: CategoryLike | null | undefined): ExpenseProblems {
  const out: ExpenseProblems = {};
  if (!e.receiptUrl && !e.lostReason) out.receipt = 'Upload the receipt, or say why it’s lost';
  if (!e.category || !category) out.category = 'Choose a category';
  // A category with types needs one picked.
  else if (shownSubs(category).length && !e.subcategory) out.subcategory = 'Choose the type';
  const f = fieldsOf(category, e.subcategory || '');
  if (f.customer && !e.customerId) out.customer = 'Choose the customer';
  if (f.note && !String(e.note || '').trim()) out.note = 'Add a note';
  return out;
}

/** One plain line for the list and the reminder: what the cardholder still has to do. */
export const missingLine = (missing: ExpenseProblems) => {
  const parts: string[] = [];
  if (missing.receipt) parts.push('upload the receipt');
  if (missing.category) parts.push('pick a category');
  if (missing.subcategory) parts.push('pick the type');
  if (missing.customer) parts.push('add the customer');
  if (missing.note) parts.push(missing.customer ? 'a note' : 'add a note');
  if (!parts.length) return '';
  const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
};

/**
 * A save's status. There are no new drafts since 2026-11-26 (owner): a save must be complete, so it goes to the approver.
 * An incomplete save is refused by the routes (`incompleteRefusal`); the one that still gets here is an old draft / sent-back /
 * Missing row, a statement row or an Admin's charge with nothing on it, which keeps the status it has.
 */
export const statusAfterSave = (complete: boolean, before?: string, hasProof = true): StatusKey => {
  if (complete) return 'waiting';
  // An Amex charge's Missing row stays Missing until a receipt or a lost-receipt reason is on it.
  if (before === 'missing' && !hasProof) return 'missing';
  return (before || 'waiting') as StatusKey;
};

/** Words for a save that is missing something (owner, 2026-11-26: no drafts, so nothing incomplete is saved). */
export const INCOMPLETE_MESSAGE = 'Fill in what’s missing to send it for approval.';

/**
 * Whether a save may be incomplete: never, except for a receipt that is already waiting / approved with nothing on it — a bank
 * statement's refund or fee row, or an Admin's own charge, which need no receipt or category (they wait for Accounting).
 */
export const mayStayIncomplete = (e: { status?: unknown; receiptUrl?: unknown; lostReason?: unknown; statementKind?: unknown } | null | undefined) =>
  Boolean(e) && (Boolean(e!.statementKind) || ((e!.status === 'waiting' || e!.status === 'approved') && !e!.receiptUrl && !e!.lostReason));

/**
 * An expense that answers an Amex charge keeps Amex's day and amount (owner, 2026-11-20): what the
 * holder may still change is the category, customer, attendees, purpose, note and receipt.
 */
export const matchedChangeProblem = (before: { date: string; cents: number }, after: { date: string; cents: number }, bank = 'Amex') =>
  before.date !== after.date || before.cents !== after.cents
    ? `This is matched to a charge on the ${bank} statement, so its date and total can’t be changed.`
    : '';

/**
 * A receipt kept privately (2026-11-20): the file sits in S3 under `private/CardReceipts/`, which the CDN doesn't
 * serve, and the expense stores this app address instead of a public link. Opening it asks the server
 * (GET /api/card-receipts/files/:name), which checks who is asking.
 */
export const PRIVATE_RECEIPT_ROUTE = '/api/card-receipts/files/';
export const PRIVATE_RECEIPT_KEY_PREFIX = 'private/CardReceipts/';
/**
 * A list row's small picture, made once and kept next to (never inside) the receipt folder: `private/CardReceiptThumbs/<width>/<name>`.
 * A different prefix on purpose: the audit's listing, the archive and every script read `private/CardReceipts/` and must never see a
 * derived file. Regenerable, so it is not archived.
 */
export const PRIVATE_RECEIPT_THUMB_PREFIX = 'private/CardReceiptThumbs/';
const PRIVATE_NAME = /^(?:img|pdf)_\d{10,14}_[0-9a-f]{24}\.[a-z0-9]{3,4}$/;
export const isPrivateReceiptName = (name: unknown): name is string => typeof name === 'string' && PRIVATE_NAME.test(name);
/** The file name inside a private receipt address, or '' when it isn't one. */
export const privateReceiptNameOf = (url: unknown): string => {
  if (typeof url !== 'string' || !url.startsWith(PRIVATE_RECEIPT_ROUTE)) return '';
  const name = url.slice(PRIVATE_RECEIPT_ROUTE.length);
  return isPrivateReceiptName(name) ? name : '';
};
/** The address saved on an expense for a private file stored at `key` (private/CardReceipts/<name>), or ''. */
export const privateReceiptUrlOfKey = (key: string): string => {
  if (!key.startsWith(PRIVATE_RECEIPT_KEY_PREFIX)) return '';
  const name = key.slice(PRIVATE_RECEIPT_KEY_PREFIX.length);
  return isPrivateReceiptName(name) ? `${PRIVATE_RECEIPT_ROUTE}${name}` : '';
};

/** A receipt's own file: stored by this app in the CardReceipts folder (never any other link or file). */
export const isReceiptFolderUrl = (url: unknown): boolean =>
  Boolean(privateReceiptNameOf(url)) || (typeof url === 'string' && /\/CardReceipts\/[^/?#]+$/.test(url.split('?')[0] || ''));

/**
 * The card holder may change it until anyone has approved it (owner, 2026-11-26: the first approval locks it — Accounting's, the
 * second one's, or an answer to a question) and while it isn't voided. Someone with Edit any receipt is not held to this (`anyoneMayEdit`).
 */
export const holderMayEdit = (e: { status: string; voided?: unknown; approval?: unknown; secondApproval?: unknown }) =>
  !e.voided && e.status !== 'approved' && !e.approval && !e.secondApproval;

/** Someone who manages company cards (admin, accounting) may fix another person's receipt only while it is a draft or sent back; the edit is kept in its history. */
export const managerMayEdit = (e: { status: string; voided?: unknown }) => !e.voided && (e.status === 'draft' || e.status === 'sent_back');

/** What someone with "Edit any receipt" may still change: anything not voided, approved ones too. */
export const anyoneMayEdit = (e: { voided?: unknown }) => !e.voided;

/**
 * A save by someone with "Edit any receipt": a waiting or approved receipt keeps its status and its approvals (a typo fixed by
 * Accounting isn't approved again); a missing / draft / sent-back one follows the usual rule.
 */
export const statusAfterAnyEdit = (before: string, complete: boolean, hasProof: boolean): StatusKey =>
  before === 'waiting' || before === 'approved' ? before as StatusKey : statusAfterSave(complete, before, hasProof);

/** A delete asks why; the reason is kept with the copy of the receipt. */
export const DELETE_REASON_MIN = 5;
export const deleteReasonProblem = (reason: unknown) => (String(reason ?? '').trim().length < DELETE_REASON_MIN ? 'Say why it’s being deleted (a few words)' : '');

/** Fields that differ, in words, for the history line. */
export function changeSummary(before: Partial<CleanExpense>, after: CleanExpense) {
  const names: [keyof CleanExpense, string][] = [
    ['date', 'date'], ['merchant', 'merchant'], ['cents', 'total'], ['subtotalCents', 'subtotal'], ['feesCents', 'fees'], ['taxCents', 'tax'],
    ['tipCents', 'tip'], ['category', 'category'], ['subcategory', 'type'], ['customerId', 'customer'], ['attendees', 'who attended'],
    ['purpose', 'purpose'], ['note', 'note'], ['recurring', 'recurring'], ['receiptUrl', 'receipt'], ['moreReceipts', 'more receipt files'], ['lostReason', 'lost-receipt reason']
  ];
  return names.filter(([k]) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)).map(([, n]) => n);
}

// ── Possible repeats ────────────────────────────────────────────────────────

/**
 * The same receipt saved twice: same cardholder, same day, same total. The
 * merchant isn't compared — it reads differently from photo to photo. The
 * cardholder can still save it ("Save anyway") when it really is a second
 * purchase.
 */
export function possibleRepeat<T extends { id?: string; _id?: unknown; userId: string; date: string; cents: number; voided?: unknown }>(
  list: readonly T[], next: { id?: string; userId: string; date: string; cents: number }
) {
  return list.find((e) => !e.voided && String(e.id ?? e._id) !== String(next.id)
    && e.userId === next.userId && e.date === next.date && e.cents === next.cents) || null;
}

/**
 * "Update the saved one" on a repeat (owner, 2026-11-25): the receipt being added is the same purchase as one already
 * saved, so instead of a second expense it fixes that one. Never an approved receipt (owner: nobody saves / edits /
 * updates an approved one again) and never a voided one.
 */
export const mergeableRepeat = (e: { status: string; voided?: unknown }) => !e.voided && e.status !== 'approved';

/**
 * What the new receipt changes on the saved one, as the body of an ordinary edit (owner's rules): its photo, its total
 * and its category (with that category's type, and its customer when the new one names one) — the merchant stays the
 * one the bank's report gave it, and so do the day, the note, the card and everything else. A subtotal / fees / tax / tip
 * read from the new photo come with it; a note is taken only when the saved one has none. With no category on the
 * new receipt the saved one keeps its own. A new lost-receipt reason (no photo) never replaces a photo.
 */
export function mergeIntoSaved(saved: CleanExpense, incoming: CleanExpense): ExpenseInput {
  const newCategory = incoming.category && incoming.category !== saved.category ? incoming.category : '';
  const takeCategory = Boolean(incoming.category);
  const money = (cents: number | null) => centsText(cents);
  const readBill = incoming.subtotalCents != null;
  return {
    date: saved.date,
    merchant: saved.merchant,
    total: money(incoming.cents),
    subtotal: money(readBill ? incoming.subtotalCents : saved.subtotalCents),
    fees: money(readBill ? incoming.feesCents : saved.feesCents),
    tax: money(readBill ? incoming.taxCents : saved.taxCents),
    tip: money(readBill ? incoming.tipCents : saved.tipCents),
    category: takeCategory ? incoming.category : saved.category,
    subcategory: takeCategory ? incoming.subcategory : saved.subcategory,
    customerId: newCategory && incoming.customerId ? incoming.customerId : saved.customerId,
    customerName: newCategory && incoming.customerId ? incoming.customerName : saved.customerName,
    attendees: saved.attendees,
    purpose: saved.purpose,
    note: saved.note || incoming.note,
    recurring: saved.recurring,
    receiptUrl: incoming.receiptUrl || saved.receiptUrl,
    // The saved receipt's other files stay (the new photo replaces only its first one), then the new one's own.
    moreReceipts: [...new Set([...saved.moreReceipts, ...incoming.moreReceipts])].slice(0, MAX_RECEIPT_FILES - 1),
    lostReason: incoming.receiptUrl || saved.receiptUrl ? '' : saved.lostReason || incoming.lostReason
  };
}

/** What a repeat's answer tells the screen about the saved receipt (the 409 `repeat` body). */
export type RepeatInfo = {
  id: string; merchant: string; date: string; cents: number;
  /** Where the saved receipt stands (draft, waiting, sent_back, approved…). */
  status: string;
  /** Updating it is allowed: it isn't approved or voided, and the person asking may edit it (the same rule as an edit). */
  canMerge: boolean;
  /** Updating it would take back approvals already given (the cardholder's own edit does; Accounting's "edit any" doesn't). */
  clearsApprovals: boolean;
};
export const repeatInfoOf = (e: { _id?: unknown; id?: unknown; merchant?: unknown; date?: unknown; cents?: unknown; status?: unknown; voidedAt?: unknown; approval?: unknown; secondApproval?: unknown }, { keepsApprovals, mayEdit }: { keepsApprovals: boolean; mayEdit: boolean }): RepeatInfo => {
  const status = String(e.status ?? '');
  return {
    id: String(e.id ?? e._id ?? ''), merchant: String(e.merchant ?? ''), date: String(e.date ?? ''), cents: Number(e.cents) || 0, status,
    canMerge: mayEdit && mergeableRepeat({ status, voided: e.voidedAt }),
    clearsApprovals: !keepsApprovals && Boolean(e.approval || e.secondApproval)
  };
};

// ── Approval ────────────────────────────────────────────────────────────────

/** Approve: only a waiting one; a lost receipt needs a comment. Send back: always a comment. */
export function decisionProblem(action: 'approve' | 'send_back', e: { status: string; lostReason?: string; voided?: unknown }, comment: string) {
  if (e.voided) return 'This expense was voided.';
  if (e.status !== 'waiting') return e.status === 'approved' ? 'It’s already approved.' : 'It isn’t waiting for approval.';
  if (action === 'send_back' && !comment.trim()) return 'Say what needs fixing.';
  if (action === 'approve' && e.lostReason && !comment.trim()) return 'A lost receipt needs your comment to approve it.';
  return '';
}

// ── Totals and the list ─────────────────────────────────────────────────────

type Countable = { status: string; cents: number; voided?: unknown; userId?: string };
export function statusTotals(list: readonly Countable[]) {
  const live = list.filter((e) => !e.voided);
  const by = Object.fromEntries(STATUS_KEYS.map((k) => [k, { count: 0, cents: 0 }])) as Record<string, { count: number; cents: number }>;
  for (const e of live) {
    const t = by[e.status];
    if (t) { t.count += 1; t.cents += e.cents; }
  }
  return {
    byStatus: by,
    count: live.length,
    cents: live.reduce((s, e) => s + e.cents, 0),
    holders: new Set(live.map((e) => e.userId).filter(Boolean)).size,
    open: live.filter((e) => e.status !== 'approved').length
  };
}

// ── Excel ───────────────────────────────────────────────────────────────────

export type ExportExpense = {
  date: string; location: string; holderName: string; cardLabel: string; issuer?: string; merchant: string; cents: number;
  category: string; subcategory?: string; customerName?: string; attendees?: string[]; purpose?: string; receiptUrl?: string; moreReceipts?: readonly string[]; lostReason?: string;
  status: string; approval?: { byName?: string; at?: string | Date; comment?: string } | null; note?: string; recurring?: boolean;
  voided?: unknown;
  /** refund / fee / refunded_charge for a row made from a bank statement line (src/utils/statementRows.ts). */
  statementKind?: string;
  /** Accounting's "No receipt needed" decision (src/utils/noReceipt.ts). */
  noReceipt?: { label?: string; detail?: string; byName?: string } | null;
  /** The statement month ('YYYY-MM') the receipt's bank statement line is on; '' = no line answers it; undefined = not asked (no column). */
  statementMonth?: string;
};

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** '2026-11' → 'November 2026' (the export's Statement month; the same words the Statements tab uses). */
const statementMonthWords = (ym: string) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? `${FULL_MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : ym);

/**
 * The export's rows. The first six columns are the card log accounting
 * keeps today, in its order and format (owner's sample, 2026-11-05); the new
 * information comes after them.
 */
export function exportRows(list: readonly ExportExpense[], categories: readonly CategoryLike[]) {
  const label = (name: string) => categories.find((c) => c.name === name)?.label || name;
  return list.filter((e) => !e.voided).map((e) => ({
    'Transaction Date': usDate(e.date),
    Location: (e.location || '').toUpperCase(),
    'C C Holder Name': (e.holderName || '').toUpperCase(),
    'Credit Card Number': e.cardLabel || '',
    Description: (e.merchant || '').toUpperCase(),
    'Spent Amount': e.cents / 100,
    Bank: e.issuer ? issuerName(e.issuer) : '',
    Category: label(e.category),
    'Sub-category': subLabel(categories.find((c) => c.name === e.category), e.subcategory || ''),
    Customer: e.customerName || '',
    Attendees: (e.attendees || []).join(', '),
    'Business purpose': e.purpose || '',
    Note: e.note || '',
    Receipt: e.receiptUrl ? 'Yes' : e.lostReason ? `Lost: ${e.lostReason}` : e.noReceipt ? 'Not needed' : 'No',
    Recurring: e.recurring ? 'Yes' : '',
    Status: statusOf(e.status)?.label || e.status,
    // 'Refund' / 'Fee' / 'Refunded charge' for a row made from the bank statement, blank for a receipt (2026-11-25).
    'Entry type': statementKindLabel(e.statementKind),
    'Approved by': e.approval?.byName || '',
    'Approved on': e.approval?.at ? new Date(e.approval.at).toISOString().slice(0, 10) : '',
    'Approver comment': e.approval?.comment || '',
    'Receipt link': e.receiptUrl || '',
    // The payment's other files, one per line (after the columns accounting already uses).
    'More receipt links': (e.moreReceipts || []).join('\n'),
    // Accounting's "No receipt needed": the reason (and what was said), then who marked it — the last columns, so the sheets accounting keeps don't move.
    'No receipt reason': e.noReceipt ? (e.noReceipt.detail ? `${e.noReceipt.label}: ${e.noReceipt.detail}` : String(e.noReceipt.label || '')) : '',
    'Marked no receipt by': e.noReceipt?.byName || '',
    // Only for a login that may use statements (the server sends it to nobody else), so no one else's file changes (2026-12-11).
    ...(e.statementMonth !== undefined ? { 'Statement month': e.statementMonth ? statementMonthWords(e.statementMonth) : '' } : {})
  }));
}

/**
 * Which of a person's own cards a receipt is on. `wanted` is the card the form chose; blank means their first
 * (the Amex card first), so an older client that sends nothing behaves as before. A card that isn't theirs, or
 * isn't active, is refused — never trusted from the request.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- takes stored card records of either database
export function chooseCard<T extends Record<string, any>>(cards: readonly T[], wanted: unknown): { card: T | null; problem: string } {
  if (!cards.length) return { card: null, problem: '' };
  const id = String(wanted ?? '').trim();
  if (!id) return { card: cards[0]!, problem: '' };
  const card = cards.find((c) => String(c._id) === id);
  return card ? { card, problem: '' } : { card: null, problem: 'Choose one of your cards.' };
}
