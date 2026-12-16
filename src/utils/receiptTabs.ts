/**
 * Who sees the Statements and Cards tabs of Credit Card Receipts (owner, 2026-12-12: "make statements and cards a button — whoever
 * has that button can see them"). Each tab is its own switch under Users & Roles → Credit Card Receipts, and holding it is all
 * it takes: **Amex check** opens Statements, **View cards** (or **Manage cards**, which includes it) opens Cards. The server
 * checks the same rule on every route; the screens only mirror it. What a viewer may read *inside* a tab is still limited — an
 * Admin's own receipts stay with Accounting, Admins and that Admin (receiptApproval.ts `mayViewHolderReceipts`).
 */
import { CARD_RECEIPTS } from './cardReceipts.ts';

type Who = { permissions?: readonly string[] | null } | null | undefined;
const holds = (user: Who, key: string) => (user?.permissions || []).includes(key);

/** Statements: the Amex check switch. */
export const mayUseStatements = (user: Who) => holds(user, CARD_RECEIPTS.STATEMENTS);

/** Cards: View cards, or Manage cards (which includes it). */
export const mayUseCards = (user: Who) => holds(user, CARD_RECEIPTS.VIEW_CARDS) || holds(user, CARD_RECEIPTS.MANAGE_CARDS);

/** Changing a card (add, edit, delete, set up from a statement): Manage cards. */
export const mayManageCards = (user: Who) => holds(user, CARD_RECEIPTS.MANAGE_CARDS);
