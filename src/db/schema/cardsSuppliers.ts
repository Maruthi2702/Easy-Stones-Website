/**
 * Credit Card Receipts (one company card per person, receipt categories, the
 * expenses with their approval and history) and the Supplier POs / portal
 * (suppliers, their portal logins, POs with lines, blocks with bundles).
 *
 * A supplier note ({ text, lang, translations, by, at }) is one value and is
 * kept whole as jsonb wherever it appears. History lines get their own tables.
 */
import { pgTable, text, integer, bigint, boolean, jsonb, index, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { objectId, moment, day, decimal, textArray, idFormat, oneOf } from './columns.ts';
import { locations, users } from './reference.ts';
import { customers } from './customers.ts';

/* ---- Credit Card Receipts ---- */

export const companyCards = pgTable('company_cards', {
  id: objectId('id').primaryKey(),
  /** Null = a card set up before its holder has a login (assigned later; src/utils/amexStatement.ts). */
  userId: objectId('user_id').references(() => users.id),
  /** The card's id as accounting writes it, e.g. 'MARU92069'. */
  label: text('label').notNull(),
  issuer: text('issuer').notNull().default('amex'),
  lastDigits: text('last_digits').notNull(),
  /** The name Amex prints for this card (its "Card Member"), kept by staff to compare with the cardholder; '' = none typed. */
  amexName: text('amex_name').notNull().default(''),
  /** The branch name the card belongs to, kept on the card so one with no holder yet still shows a location; '' = none. */
  location: text('location').notNull().default(''),
  active: boolean('active').notNull().default(true),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('company_cards'),
  // One active card per person **per bank** (2026-11-21: a person may hold an Amex and an Encore card).
  uniqueIndex('company_cards_active_user_issuer_key').on(t.userId, t.issuer).where(sql`active`),
  uniqueIndex('company_cards_active_label_key').on(t.label).where(sql`active`),
  oneOf('company_cards', 'issuer', ['amex', 'encore', 'other'])
]);

export const receiptCategories = pgTable('receipt_categories', {
  id: objectId('id').primaryKey(),
  /** What expenses store; never changes. */
  name: text('name').notNull().unique('receipt_categories_name_key'),
  label: text('label').notNull(),
  order: integer('order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  needsCustomer: boolean('needs_customer').notNull().default(false),
  needsAttendees: boolean('needs_attendees').notNull().default(false),
  needsPurpose: boolean('needs_purpose').notNull().default(false),
  /** A receipt in this category must carry a note (2026-11-23). The two columns above are no longer asked for; they stay so no data is dropped. */
  needsNote: boolean('needs_note').notNull().default(false),
  needsRecurring: boolean('needs_recurring').notNull().default(false),
  /** The types under it ([{ name, label, active, isDefault, fields }], in order), kept whole. */
  subcategories: jsonb('subcategories').notNull().default(sql`'[]'::jsonb`),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, () => [idFormat('receipt_categories')]);

/** The reasons Accounting picks for "No receipt needed" (2026-12-11): an editable list, Postgres only. `name` is stored and never changes. */
export const noReceiptReasons = pgTable('no_receipt_reasons', {
  id: objectId('id').primaryKey(),
  name: text('name').notNull().unique('no_receipt_reasons_name_key'),
  label: text('label').notNull(),
  order: integer('order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  /** Marking with this reason must say more in a note (e.g. "Other"). */
  needsDetail: boolean('needs_detail').notNull().default(false),
  updatedBy: text('updated_by').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, () => [idFormat('no_receipt_reasons')]);

export const CARD_EXPENSE_STATUSES = ['missing', 'draft', 'waiting', 'sent_back', 'approved'] as const;

/** One card expense: the uploaded receipt is the expense (CLAUDE.md, Credit Card Receipts). */
export const cardExpenses = pgTable('card_expenses', {
  id: objectId('id').primaryKey(),
  userId: objectId('user_id').references(() => users.id),
  holderName: text('holder_name').notNull().default(''),
  cardId: objectId('card_id').references(() => companyCards.id),
  cardLabel: text('card_label').notNull(),
  /** The holder's home location, saved on the expense (null = none). */
  locationId: objectId('location_id').references(() => locations.id),
  day: day('day').notNull(),
  /** 'YYYY-MM' */
  month: text('month').notNull(),
  merchant: text('merchant').notNull(),
  cents: bigint('cents', { mode: 'number' }).notNull(),
  subtotalCents: bigint('subtotal_cents', { mode: 'number' }),
  /** Delivery charge, service fee and the like, added up (2026-11-26); information only, like tax and tip. */
  feesCents: bigint('fees_cents', { mode: 'number' }),
  taxCents: bigint('tax_cents', { mode: 'number' }),
  tipCents: bigint('tip_cents', { mode: 'number' }),
  /** Null until a category is picked (a draft). */
  category: text('category').references(() => receiptCategories.name),
  /** One of the category's types (its `name`); '' = none. */
  subcategory: text('subcategory').notNull().default(''),
  customerId: objectId('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  customerName: text('customer_name').notNull().default(''),
  attendees: textArray('attendees'),
  purpose: text('purpose').notNull().default(''),
  note: text('note').notNull().default(''),
  recurring: boolean('recurring').notNull().default(false),
  receiptUrl: text('receipt_url').notNull().default(''),
  /** SHA-256 of the receipt file as picked (src/utils/receiptFile.ts), to warn when the same photo is uploaded twice; '' = not known. */
  receiptHash: text('receipt_hash').notNull().default(''),
  /**
   * The other files for the same payment (2026-11-30: two or three invoices, both sides of a receipt), after `receipt_url`:
   * [{ url, hash }]. Nothing that asks "has a receipt?" reads this; only the file route, the same-photo check and the screens.
   */
  moreReceipts: jsonb('more_receipts').notNull().default(sql`'[]'::jsonb`),
  /**
   * '' for a receipt; 'refund' | 'fee' | 'refunded_charge' for a row made from a bank statement line (2026-11-25): no receipt
   * is needed and Accounting alone approves it (src/utils/statementRows.ts).
   */
  statementKind: text('statement_kind').notNull().default(''),
  lostReason: text('lost_reason').notNull().default(''),
  /**
   * Accounting's "No receipt needed" decision (2026-12-11, src/utils/noReceipt.ts): { reason (the list's name), label, detail,
   * by, byName, at } or null. A row with it is not a charge placeholder: a later upload does not replace it.
   */
  noReceipt: jsonb('no_receipt'),
  /**
   * "Charge changed, please verify" (2026-12-17, src/utils/chargeChange.ts): a later bank upload changed the amount or day of the
   * charge this receipt answers. { reference, issuer, at, by, was: { date, cents }, now: { date, cents } } or null. The receipt stays
   * linked to its charge until its cardholder (or Accounting) accepts the bank's figures or says it isn't this charge.
   */
  chargeChange: jsonb('charge_change'),
  status: text('status').notNull(),
  /**
   * The second-approval limit this receipt is judged by, saved from its cardholder's role the first time it is sent for
   * approval (2026-12-26, src/utils/secondApprovalLimit.ts); null until then, when the role's limit now applies.
   */
  secondLimitCents: integer('second_limit_cents'),
  approvedById: text('approved_by_id'),
  approvedByName: text('approved_by_name'),
  approvedAt: moment('approved_at'),
  approvalComment: text('approval_comment'),
  /**
   * The approved_* columns are the **Accounting approval** (src/utils/receiptApproval.ts); this says who gave it:
   * 'accounting' or 'admin' (standing in). Null on receipts approved before 2026-11-23's rules.
   */
  approvedAs: text('approved_as'),
  /** The second approval ($150+): { by, byName, at, comment, as: 'manager' | 'admin' } or null. */
  secondApproval: jsonb('second_approval'),
  /** The clarification question: { to, toName, by, byName, at, question, answer, answeredAt } or null. Open while answeredAt is null. */
  ask: jsonb('ask'),
  /**
   * Reminders sent (src/utils/receiptReminders.ts): { missing2At, missing3At } for the automatic Missing-receipt emails,
   * { lastDay, lastAt, lastBy, lastByName } for the last manual one (once per receipt per day).
   */
  reminders: jsonb('reminders').notNull().default(sql`'{}'::jsonb`),
  sentBackById: text('sent_back_by_id'),
  sentBackByName: text('sent_back_by_name'),
  sentBackAt: moment('sent_back_at'),
  sentBackComment: text('sent_back_comment'),
  createdBy: text('created_by').notNull().default(''),
  /** Who typed it when added on the cardholder's behalf; null = the cardholder. */
  addedById: text('added_by_id'),
  voidedAt: moment('voided_at'),
  voidedBy: text('voided_by').notNull().default(''),
  voidReason: text('void_reason').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('card_expenses'),
  index('card_expenses_month_day_idx').on(t.month, t.day),
  // A From–To range reads by day alone (audit R-09, 2026-12-23): without this a 12-month range scanned the whole table.
  index('card_expenses_day_idx').on(t.day),
  index('card_expenses_user_month_idx').on(t.userId, t.month),
  index('card_expenses_status_user_idx').on(t.status, t.userId),
  index('card_expenses_receipt_hash_idx').on(t.receiptHash),
  // File lookups (2026-12-18): "which receipt holds this file" runs on every receipt opened (GET /files/:name) and every save that names a file.
  index('card_expenses_receipt_url_idx').on(t.receiptUrl),
  index('card_expenses_more_receipts_idx').using('gin', t.moreReceipts.op('jsonb_path_ops')),
  oneOf('card_expenses', 'status', CARD_EXPENSE_STATUSES)
]);

export const cardExpenseHistory = pgTable('card_expense_history', {
  expenseId: objectId('expense_id').notNull().references(() => cardExpenses.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  at: moment('at').notNull(),
  by: text('by').notNull().default(''),
  action: text('action').notNull(),
  changes: text('changes').notNull().default('')
}, t => [primaryKey({ columns: [t.expenseId, t.position] })]);

/**
 * A card-receipt digest already sent to a person on a day (src/utils/receiptDigest.ts), so one hourly run, a second server or a
 * retry never sends one twice. Written BEFORE sending and given back when nobody could be reached, like `visit_reminder_stamps`.
 * `day` is the day on the person's own branch clock. Postgres only.
 */
export const receiptDigestStamps = pgTable('receipt_digest_stamps', {
  userId: objectId('user_id').notNull(),
  day: day('day').notNull(),
  sentAt: moment('sent_at').notNull().defaultNow()
}, t => [primaryKey({ columns: [t.userId, t.day] })]);

/**
 * Download receipts for audit (2026-12-09, src/utils/receiptAudit.ts): one row per request. `plan` is fixed when it is
 * asked for (every file's key and place in the ZIPs, and the index's rows), so the background job only copies; `parts`
 * says which ZIPs are written (key, size, when). `lease_until` keeps two runners off the same request. Postgres only.
 */
export const cardReceiptAudits = pgTable('card_receipt_audits', {
  id: objectId('id').primaryKey(),
  requestedBy: objectId('requested_by').notNull(),
  requestedByName: text('requested_by_name').notNull().default(''),
  fromDay: day('from_day').notNull(),
  toDay: day('to_day').notNull(),
  bank: text('bank').notNull().default(''),
  includeVoided: boolean('include_voided').notNull().default(false),
  status: text('status').notNull().default('queued'),
  plan: jsonb('plan').notNull(),
  parts: jsonb('parts').notNull(),
  totalFiles: integer('total_files').notNull().default(0),
  totalBytes: bigint('total_bytes', { mode: 'number' }).notNull().default(0),
  doneFiles: integer('done_files').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  error: text('error').notNull().default(''),
  leaseUntil: moment('lease_until'),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow(),
  readyAt: moment('ready_at'),
  expiresAt: moment('expires_at')
}, t => [
  index('card_receipt_audits_requested_by_idx').on(t.requestedBy, t.createdAt),
  index('card_receipt_audits_status_idx').on(t.status),
  oneOf('card_receipt_audits', 'status', ['queued', 'working', 'ready', 'failed'])
]);

/**
 * A receipt deleted for good (2026-11-24, "Delete receipts"): the whole expense as it was, with who deleted it and why.
 * No link to card_expenses (the row is gone); an admin can read it back from here. Postgres only.
 */
export const cardExpenseDeletions = pgTable('card_expense_deletions', {
  expenseId: objectId('expense_id').primaryKey(),
  expense: jsonb('expense').notNull(),
  deletedBy: text('deleted_by').notNull(),
  reason: text('reason').notNull(),
  deletedAt: moment('deleted_at').notNull().defaultNow()
});

/* ---- Suppliers ---- */

export const suppliers = pgTable('suppliers', {
  id: objectId('id').primaryKey(),
  name: text('name').notNull(),
  spsName: text('sps_name').notNull().default(''),
  spsKey: text('sps_key').notNull().default(''),
  country: text('country').notNull().default(''),
  language: text('language').notNull().default('en'),
  timeZone: text('time_zone').notNull().default(''),
  contactName: text('contact_name').notNull().default(''),
  email: text('email').notNull().default(''),
  phone: text('phone').notNull().default(''),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdBy: text('created_by').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('suppliers'),
  uniqueIndex('suppliers_sps_key_key').on(t.spsKey).where(sql`sps_key > ''`),
  index('suppliers_name_idx').on(t.name)
]);

/** History lines shared by suppliers, POs and blocks: who (staff or supplier side) did what. */
const historyTable = (name: string, parent: string, ref: () => { id: ReturnType<typeof objectId> }) => pgTable(name, {
  parentId: objectId(parent).notNull().references(ref as never, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  at: moment('at').notNull(),
  by: text('by').notNull().default(''),
  side: text('side').notNull().default('staff'),
  action: text('action').notNull(),
  changes: text('changes').notNull().default('')
}, t => [primaryKey({ columns: [t.parentId, t.position] })]);

export const supplierHistory = historyTable('supplier_history', 'supplier_id', () => suppliers.id as never);

/** One portal login per supplier (src/services/supplierSession.ts). */
export const supplierLogins = pgTable('supplier_logins', {
  id: objectId('id').primaryKey(),
  supplierId: objectId('supplier_id').notNull().references(() => suppliers.id),
  name: text('name').notNull(),
  email: text('email').notNull(),
  /** bcrypt hash ('' until they choose one). */
  password: text('password').notNull().default(''),
  language: text('language').notNull().default('en'),
  active: boolean('active').notNull().default(true),
  sessionVersion: integer('session_version').notNull().default(0),
  linkTokenHash: text('link_token_hash').notNull().default(''),
  linkExpiresAt: moment('link_expires_at'),
  loginAttempts: integer('login_attempts').notNull().default(0),
  lockUntil: moment('lock_until'),
  lastLoginAt: moment('last_login_at'),
  lastSeenAt: moment('last_seen_at'),
  invitedAt: moment('invited_at'),
  invitedBy: text('invited_by').notNull().default(''),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('supplier_logins'),
  uniqueIndex('supplier_logins_email_key').on(t.email),
  index('supplier_logins_supplier_idx').on(t.supplierId),
  index('supplier_logins_link_idx').on(t.linkTokenHash).where(sql`link_token_hash > ''`)
]);

export const supplierPos = pgTable('supplier_pos', {
  id: objectId('id').primaryKey(),
  poNumber: text('po_number').notNull(),
  supplierId: objectId('supplier_id').notNull().references(() => suppliers.id),
  supplierName: text('supplier_name').notNull().default(''),
  shipTo: text('ship_to').notNull().default(''),
  readyBy: day('ready_by'),
  buyerId: text('buyer_id').notNull().default(''),
  buyerName: text('buyer_name').notNull().default(''),
  note: jsonb('note'),
  source: text('source').notNull().default('typed'),
  status: text('status').notNull().default('open'),
  statusReason: text('status_reason').notNull().default(''),
  assignedAt: moment('assigned_at'),
  createdBy: text('created_by').notNull().default(''),
  version: integer('version').notNull().default(0),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('supplier_pos'),
  uniqueIndex('supplier_pos_number_key').on(t.poNumber),
  index('supplier_pos_supplier_status_idx').on(t.supplierId, t.status),
  index('supplier_pos_status_updated_idx').on(t.status, t.updatedAt),
  oneOf('supplier_pos', 'source', ['typed', 'sps']),
  oneOf('supplier_pos', 'status', ['open', 'closed', 'cancelled'])
]);

/** A PO's material lines; a block is offered against one. */
export const supplierPoLines = pgTable('supplier_po_lines', {
  poId: objectId('po_id').notNull().references(() => supplierPos.id, { onDelete: 'cascade' }),
  /** The line's own id (blocks name it). */
  id: text('id').notNull(),
  position: integer('position').notNull(),
  material: text('material').notNull(),
  thickness: text('thickness').notNull().default(''),
  finish: text('finish').notNull().default(''),
  slabs: integer('slabs').notNull(),
  note: text('note').notNull().default('')
}, t => [primaryKey({ columns: [t.poId, t.id] }), uniqueIndex('supplier_po_lines_position_key').on(t.poId, t.position)]);

export const supplierPoHistory = historyTable('supplier_po_history', 'po_id', () => supplierPos.id as never);

export const supplierBlocks = pgTable('supplier_blocks', {
  id: objectId('id').primaryKey(),
  poId: objectId('po_id').notNull().references(() => supplierPos.id),
  poNumber: text('po_number').notNull(),
  supplierId: objectId('supplier_id').notNull().references(() => suppliers.id),
  lineId: text('line_id').notNull(),
  material: text('material').notNull().default(''),
  thickness: text('thickness').notNull().default(''),
  finish: text('finish').notNull().default(''),
  blockNumber: text('block_number').notNull().default(''),
  sizeLength: decimal('size_length'),
  sizeHeight: decimal('size_height'),
  sizeUnit: text('size_unit'),
  note: jsonb('note'),
  decisionNote: jsonb('decision_note'),
  stage: text('stage').notNull().default('draft'),
  firstSentAt: moment('first_sent_at'),
  /** Purchasing entered it for the supplier ('Added by …', never shown to them). */
  enteredBy: text('entered_by').notNull().default(''),
  enteredById: text('entered_by_id').notNull().default(''),
  sentAt: moment('sent_at'),
  createdBy: text('created_by').notNull().default(''),
  version: integer('version').notNull().default(0),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  idFormat('supplier_blocks'),
  index('supplier_blocks_po_idx').on(t.poId),
  index('supplier_blocks_supplier_stage_idx').on(t.supplierId, t.stage),
  index('supplier_blocks_stage_sent_idx').on(t.stage, t.sentAt),
  oneOf('supplier_blocks', 'size_unit', ['in', 'cm'])
]);

export const BUNDLE_STATUSES = ['draft', 'review', 'final', 'approved', 'rejected', 'retake', 'unlocked'] as const;

/** A block's bundles, one photo each, through the two approval steps. */
export const supplierBundles = pgTable('supplier_bundles', {
  blockId: objectId('block_id').notNull().references(() => supplierBlocks.id, { onDelete: 'cascade' }),
  id: text('id').notNull(),
  position: integer('position').notNull(),
  n: integer('n').notNull(),
  slabs: integer('slabs'),
  photoUrl: text('photo_url').notNull().default(''),
  photoAt: moment('photo_at'),
  /** [{ url, at }] — photos it replaced. */
  previousPhotos: jsonb('previous_photos').notNull().default(sql`'[]'::jsonb`),
  status: text('status').notNull().default('draft'),
  round: integer('round').notNull().default(0),
  sentAt: moment('sent_at'),
  step1Decision: text('step1_decision'),
  step1By: text('step1_by'),
  step1ByName: text('step1_by_name'),
  step1At: moment('step1_at'),
  step1Reason: text('step1_reason'),
  step2Decision: text('step2_decision'),
  step2By: text('step2_by'),
  step2ByName: text('step2_by_name'),
  step2At: moment('step2_at'),
  step2Reason: text('step2_reason'),
  reason: text('reason').notNull().default(''),
  comment: jsonb('comment'),
  unlockBy: text('unlock_by'),
  unlockAt: moment('unlock_at'),
  unlockReason: text('unlock_reason')
}, t => [
  primaryKey({ columns: [t.blockId, t.id] }),
  index('supplier_bundles_status_idx').on(t.status),
  oneOf('supplier_bundles', 'status', BUNDLE_STATUSES),
  oneOf('supplier_bundles', 'step1_decision', ['approve', 'reject', 'retake']),
  oneOf('supplier_bundles', 'step2_decision', ['approve', 'reject', 'retake'])
]);

export const supplierBlockHistory = historyTable('supplier_block_history', 'block_id', () => supplierBlocks.id as never);
