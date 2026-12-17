/**
 * Credit Card Receipts → the Amex check (2026-11-20, src/utils/amexStatement.ts): every line of
 * Amex's activity exports and the upload each charge is matched to. Postgres only — new since the
 * Credit Card Receipts cutover (locked 2026-11-14), no MongoDB copy, and no foreign key into a
 * copied table, so a copy never touches these.
 *
 * A line's id is Amex's own Reference, so uploading a week twice, or weeks that overlap, never
 * adds it twice. What Amex says is refreshed by each upload; `card_id` and `expense_id` (the match)
 * are ours and an upload never clears them.
 */
import { pgTable, text, integer, bigint, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { moment, day, oneOf } from './columns.ts';

export const CARD_STATEMENT_LINE_KINDS = ['charge', 'credit', 'fee'] as const;
/** The banks whose statements are checked (2026-11-21: Encore beside Amex). A line's `issuer` is the bank of the file it came from. */
export const CARD_STATEMENT_ISSUERS = ['amex', 'encore'] as const;

export const cardStatementLines = pgTable('card_statement_lines', {
  /** The bank's Reference. Amex's own; an Encore line's is `ENC-…` (its Reference is not unique, src/utils/encoreStatement.ts). */
  reference: text('reference').primaryKey(),
  issuer: text('issuer').notNull().default('amex'),
  day: day('day').notNull(),
  description: text('description').notNull().default(''),
  cardMember: text('card_member').notNull().default(''),
  /** The account's last 5 digits (Amex's "Account #" without its dash); Encore's last 4; '' for a payment with no card. */
  digits: text('digits').notNull(),
  /** Charges positive, credits and payments negative. */
  cents: integer('cents').notNull(),
  /** charge (needs a receipt) · credit (payments, refunds, credits) · fee (interest and fees). */
  kind: text('kind').notNull(),
  amexCategory: text('amex_category').notNull().default(''),
  extended: text('extended').notNull().default(''),
  appearsAs: text('appears_as').notNull().default(''),
  address: text('address').notNull().default(''),
  cityState: text('city_state').notNull().default(''),
  zip: text('zip').notNull().default(''),
  country: text('country').notNull().default(''),
  /** The company card these digits name (company_cards.id), once one is set up. */
  cardId: text('card_id'),
  /** The expense that answers this charge (card_expenses.id): an upload, or the Missing receipt row made for it. */
  expenseId: text('expense_id'),
  /**
   * The bank statement this line is on, 'YYYY-MM' (2026-12-11, owner: accounting does the P&L by bank statement, so the
   * Statements tab and its download list a statement's lines whatever their own day). Set by the upload from the month the
   * person picked; null for a line uploaded before (read by its day until scripts/card-statement-months.ts fills it).
   */
  statementMonth: text('statement_month'),
  firstImportId: text('first_import_id').notNull(),
  lastImportId: text('last_import_id').notNull(),
  createdAt: moment('created_at').notNull().defaultNow(),
  updatedAt: moment('updated_at').notNull().defaultNow()
}, t => [
  index('card_statement_lines_day_idx').on(t.day),
  index('card_statement_lines_digits_idx').on(t.digits),
  index('card_statement_lines_card_idx').on(t.cardId, t.day),
  index('card_statement_lines_month_idx').on(t.issuer, t.statementMonth),
  uniqueIndex('card_statement_lines_expense_key').on(t.expenseId).where(sql`expense_id is not null`),
  oneOf('card_statement_lines', 'kind', CARD_STATEMENT_LINE_KINDS),
  oneOf('card_statement_lines', 'issuer', CARD_STATEMENT_ISSUERS)
]);

/** One row per upload: who, when, the file, and what it found. */
export const cardStatementImports = pgTable('card_statement_imports', {
  id: text('id').primaryKey(),
  issuer: text('issuer').notNull().default('amex'),
  fileName: text('file_name').notNull().default(''),
  periodFrom: day('period_from'),
  periodTo: day('period_to'),
  /** The statement month the person picked for this upload ('YYYY-MM'; null before 2026-12-11). */
  statementMonth: text('statement_month'),
  /**
   * Where the uploaded .xlsx itself is kept (2026-12-17, owner: "download the report"): an S3 key under `private/CardStatements/`,
   * never sent to a screen (`hasFile` is). Null = no copy kept: an upload from before this column, one made while the file store
   * wasn't S3, or one whose copy couldn't be saved (the upload itself still stands).
   */
  fileKey: text('file_key'),
  lines: integer('lines').notNull(),
  /** Lines this file was the first to bring. */
  added: integer('added').notNull(),
  chargesCents: bigint('charges_cents', { mode: 'number' }).notNull().default(0),
  /** What the check found right after it (counts per line status, cards set up, Missing rows made). */
  summary: jsonb('summary').notNull().default(sql`'{}'::jsonb`),
  byId: text('by_id').notNull().default(''),
  byName: text('by_name').notNull().default(''),
  at: moment('at').notNull().defaultNow()
}, t => [index('card_statement_imports_at_idx').on(t.at)]);
