/**
 * Links that open one card receipt (2026-12-17): a push or an email about a single receipt goes to
 * `/sales?tab=card_receipts&receipt=<id>`, and Credit Card Receipts opens that receipt over whatever it shows.
 * One list for the server (which builds the link) and the page (which reads it), so they can't disagree.
 * A link about several receipts, or none, stays the page's own address.
 */
export const RECEIPTS_PATH = '/sales?tab=card_receipts';
export const RECEIPT_PARAM = 'receipt';

const ID = /^[0-9a-f]{24}$/i;
const idOf = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v.toLowerCase() : '');

/** The in-app path for one receipt; the page's own path when `id` isn't a receipt id. */
export const receiptPath = (id: unknown): string => {
  const clean = idOf(id);
  return clean ? `${RECEIPTS_PATH}&${RECEIPT_PARAM}=${clean}` : RECEIPTS_PATH;
};

/** The same, as a full address for an email button ('' when there is no site address). */
export const receiptUrl = (base: string, id: unknown): string => (base ? `${base.replace(/\/+$/, '')}${receiptPath(id)}` : '');

/** The receipt a URL's query string names, or '' (anything that isn't a receipt id is ignored). */
export const receiptIdIn = (search: string): string => {
  try { return idOf(new URLSearchParams(search).get(RECEIPT_PARAM)); } catch { return ''; }
};
