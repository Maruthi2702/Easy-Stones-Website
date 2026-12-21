/**
 * Reading a receipt (Credit Card Receipts → Add receipt): what we ask Claude for,
 * how its answer is checked, and which form fields it may fill. Shared by the
 * server (src/services/receiptScan.ts, src/routes/cardReceiptScan.ts) and the
 * screen (ExpenseForm). Tested in receiptScan.test.ts.
 *
 * The reading only suggests: it fills fields that are still empty, the person
 * checks them before saving, and the card / person always come from who
 * uploaded it — never from a name or digits printed on the receipt.
 */
import { parseCents, centsText } from './cardReceipts.ts';

/** What Claude answers. Every field is required; "" means it isn't on the receipt or can't be read. */
export type RawScan = {
  isReceipt: boolean;
  date: string;
  merchant: string;
  total: string;
  subtotal: string;
  fees: string;
  tax: string;
  tip: string;
  category: string;
  /** Only asked when several files are read together: false when they look like different purchases. */
  onePayment?: boolean;
};

/** A checked reading: blank / null where nothing trustworthy was read. */
export type ReceiptScan = {
  isReceipt: boolean;
  /**
   * Several files were read together as one payment (2026-11-30) and they look like different purchases:
   * different businesses or days, or totals that can't belong together. True (or absent) for a single file.
   */
  onePayment?: boolean;
  date: string;
  merchant: string;
  totalCents: number | null;
  subtotalCents: number | null;
  feesCents: number | null;
  taxCents: number | null;
  tipCents: number | null;
  category: string;
};

export type ScanCategory = { name: string; label: string; active?: boolean };

/** One payment can have up to this many files read together (the same cap as the receipt's files). */
export const MAX_SCAN_FILES = 5;

/**
 * Read while it uploads (2026-12-21): the phone sends the shrunk photo (or a small PDF) to /scan as a data URL at the same
 * time as it stores it, so the reading no longer waits for the upload. Kept well under Lambda's 6 MB request body; a bigger
 * file is stored first and read by its address, as before.
 */
export const MAX_SCAN_DATA_CHARS = 4_000_000;
const SCAN_DATA = /^data:(image\/(?:jpeg|png|gif|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/;
export type ScanMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'application/pdf';

/** A data URL the reader may take straight from the phone: its type and base64, or null (wrong kind, too big, not base64). */
export function scanDataOf(data: unknown): { mediaType: ScanMediaType; base64: string } | null {
  if (typeof data !== 'string' || data.length > MAX_SCAN_DATA_CHARS) return null;
  const m = SCAN_DATA.exec(data);
  return m ? { mediaType: m[1] as ScanMediaType, base64: m[2]! } : null;
}

/** The phone may send this file to the reader as it uploads (the same rule the server checks). */
export const canReadFromPhone = (data: string): boolean => scanDataOf(data) !== null;

/** How often the screen wakes the reader while Add receipt is open (a Lambda stays warm several minutes after a call). */
export const WARM_READER_EVERY_MS = 4 * 60 * 1000;

/** The JSON schema for Claude's structured output (output_config.format). `files` > 1 also asks whether they are one payment. */
export function scanSchema(categories: ScanCategory[], { files = 1 }: { files?: number } = {}) {
  const names = categories.filter((c) => c.active !== false).map((c) => c.name);
  const money = { type: 'string', description: 'Dollars with two decimals, e.g. "42.50"; "" if not printed or unreadable.' };
  const several = files > 1;
  return {
    type: 'object',
    additionalProperties: false,
    required: ['isReceipt', 'date', 'merchant', 'total', 'subtotal', 'fees', 'tax', 'tip', 'category', ...(several ? ['onePayment'] : [])],
    properties: {
      ...(several ? { onePayment: { type: 'boolean', description: 'false when the files look like different purchases (different businesses, different days, or totals that cannot belong to one payment); true when they are parts of one payment.' } } : {}),
      isReceipt: { type: 'boolean', description: 'false if this is not a receipt, invoice or bill for a purchase.' },
      date: { type: 'string', description: 'The purchase date as YYYY-MM-DD; "" if not printed.' },
      merchant: { type: 'string', description: 'The business paid, as people know it (e.g. "Chevron", "Home Depot"); "" if unknown.' },
      total: money,
      subtotal: money,
      fees: { type: 'string', description: 'All fees added to the bill other than tax and tip, added together (delivery charge, service fee, booking fee); "" if none.' },
      tax: money,
      tip: money,
      category: { type: 'string', enum: [...names, ''], description: 'The best matching category name, or "" if none clearly fits.' }
    }
  };
}

/**
 * The instruction sent with the receipt. Categories are listed by name and label. With `files` > 1 (several pages of one
 * payment, or an invoice and its payment slip) the files are read together, once, for the whole payment.
 */
export function scanPrompt(categories: ScanCategory[], today: string, { files = 1 }: { files?: number } = {}): string {
  const list = categories.filter((c) => c.active !== false).map((c) => `- ${c.name}: ${c.label}`).join('\n');
  const several = files > 1;
  return [
    several ? `Read these ${files} files together. They are meant to be parts of ONE payment on a company credit card (for example the pages of one invoice, or an invoice and its payment slip). Fill in the fields once, for the whole payment.`
      : 'Read this company credit-card receipt and fill in the fields.',
    `Today is ${today}. Dates on US receipts are month first (10/03/26 is 2026-10-03).`,
    ...(several ? [
      'For several files: total = the amount charged to the card for the whole payment. Use the grand total, or the amount on the payment slip. Do not add up the pages\' own page totals or subtotals unless the pages say they continue one another; when a page says "continued" or shows only part of the bill, look for the grand total on the last page.',
      'onePayment = false when the files look like different purchases (different businesses, different days, or totals that cannot belong to one payment); otherwise true.'
    ] : []),
    'total = the final amount charged to the card. If a tip is written in, include it; if the tip line is blank (a bill before the tip), total is the amount due and tip is "".',
    'subtotal = the items before fees, tax and tip. fees = delivery charge + service fee + any other added fee, summed ("" when there are none); total should equal subtotal + fees + tax + tip.',
    'Use "" for anything that is not printed or that you cannot read with confidence. Never guess a number.',
    'Ignore card numbers, names and loyalty numbers printed on the receipt.',
    'category: choose from this list only when it clearly fits, else "":',
    list || '(no categories)'
  ].join('\n');
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const realDay = (s: string) => {
  const m = DAY.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

/** A receipt older than this is still allowed on the form, but a reading that old is more likely misread. */
export const OLDEST_READ_DAYS = 400;

const money = (typed: unknown): number | null => {
  const cents = parseCents(typed);
  return cents != null && Number.isFinite(cents) && cents > 0 ? cents : null;
};

/**
 * Check Claude's answer. Anything malformed becomes blank rather than wrong:
 * a date that isn't a real day, is after today or over OLDEST_READ_DAYS back;
 * an amount that isn't money; a category not on the shown list.
 */
export function cleanScan(raw: unknown, { categories, today }: { categories: ScanCategory[]; today: string }): ReceiptScan {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof RawScan, unknown>>;
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const date = text(r.date);
  const dateOk = realDay(date) && daysBetween(date, today) >= 0 && daysBetween(date, today) <= OLDEST_READ_DAYS;
  const shown = new Set(categories.filter((c) => c.active !== false).map((c) => c.name));
  const category = text(r.category);
  const merchant = text(r.merchant).replace(/\s+/g, ' ').slice(0, 80);
  return {
    isReceipt: r.isReceipt !== false,
    onePayment: r.onePayment !== false,
    date: dateOk ? date : '',
    merchant,
    totalCents: money(r.total),
    subtotalCents: money(r.subtotal),
    feesCents: money(r.fees),
    taxCents: money(r.tax),
    tipCents: money(r.tip),
    category: shown.has(category) ? category : ''
  };
}

/** True when the reading found nothing worth filling in. */
export const scanIsEmpty = (s: ReceiptScan) =>
  !s.date && !s.merchant && s.totalCents == null && s.subtotalCents == null && s.feesCents == null && s.taxCents == null && s.tipCents == null && !s.category;

export type ScanFillable = { date: string; merchant: string; total: string; subtotal: string; fees: string; tax: string; tip: string; category: string };
export type ScanField = keyof ScanFillable;

/**
 * The form values after a reading, and which fields it filled. Only empty
 * fields are filled — never one the person already typed — except the date,
 * which a new form starts on today: it is replaced while it still says
 * `startDate` (today) and nobody changed it.
 *
 * `defaultSub` (2026-12-03): the sub-category a category starts on; when the reading fills the category, `values.subcategory`
 * is set to it (the callers write it with the category).
 *
 * `replaceable` (2026-11-30, several files read together): fields that still hold an earlier *reading's* value — never one
 * the person typed or changed. A new reading may overwrite those with a different value, so the total read from page 1
 * alone gives way to the one read from all the pages.
 */
export function fillFromScan<V extends ScanFillable>(values: V, scan: ReceiptScan, { startDate, replaceable = [], defaultSub }: { startDate: string; replaceable?: readonly ScanField[]; defaultSub?: (category: string) => string }): { values: V; filled: ScanField[] } {
  const next = { ...values };
  const filled: ScanField[] = [];
  const put = (field: ScanField, value: string, empty: boolean) => {
    if (!value) return;
    if (!empty && !(replaceable.includes(field) && values[field] !== value)) return;
    (next as ScanFillable)[field] = value;
    filled.push(field);
  };
  put('date', scan.date, !values.date || (values.date === startDate && scan.date !== startDate));
  put('merchant', scan.merchant, !values.merchant.trim());
  put('total', centsText(scan.totalCents), !values.total.trim());
  put('subtotal', centsText(scan.subtotalCents), !values.subtotal.trim());
  put('fees', centsText(scan.feesCents), !values.fees.trim());
  put('tax', centsText(scan.taxCents), !values.tax.trim());
  put('tip', centsText(scan.tipCents), !values.tip.trim());
  put('category', scan.category, !values.category);
  // A category the reading chose gets its default sub-category, as picking it by hand does (2026-12-03: Gas read from a
  // receipt left Sub-category empty). Not a "filled" field of its own: the line under the photo still says "category".
  if (defaultSub && filled.includes('category')) (next as ScanFillable & { subcategory?: string }).subcategory = defaultSub(scan.category);
  return { values: next, filled };
}

const FIELD_WORDS: Record<ScanField, string> = { date: 'date', merchant: 'merchant', total: 'total', subtotal: 'subtotal', fees: 'fees', tax: 'tax', tip: 'tip', category: 'category' };

/**
 * The line under the receipt after a reading, e.g. "Filled in the date, merchant and total from the receipt. Check them."
 * After several files were read together it says so, and says when the reading changed nothing.
 */
export function scanLine(filled: ScanField[], files = 1): string {
  if (!filled.length) return files > 1 ? `Read all ${files} files together. Nothing to change.` : '';
  const words = filled.map((f) => FIELD_WORDS[f]);
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return `${files > 1 ? `Read all ${files} files together: filled in` : 'Filled in'} the ${list}${files > 1 ? '' : ' from the receipt'}. Check ${filled.length === 1 ? 'it' : 'them'}.`;
}

/** What the form says when several files were read together and they look like different purchases. */
export const NOT_ONE_PAYMENT_LINE = 'These files look like different payments. Each payment needs its own receipt: keep the one that belongs here and add the others separately.';
