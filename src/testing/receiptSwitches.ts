/**
 * Test fixtures only (owner, 2026-12-18: approval is switches, never a role name). A test names a person by the role they would
 * have in the company ("accounting", "manager"…) for readability; this hands them the switches `startupSeeds.ts` seeds onto that
 * role, which are all the rules read. Never imported by the app.
 */
import { CARD_RECEIPTS as C } from '../utils/cardReceipts.ts';

export const SEEDED_SWITCHES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  accounting: [C.APPROVE, C.APPROVE_ACCOUNTING],
  admin: [C.APPROVE, C.APPROVE_ACCOUNTING, C.APPROVE_SECOND_ANY, C.OWN_RECEIPTS_PRIVATE],
  manager: [C.APPROVE, C.APPROVE_SECOND_BRANCH],
  director: [C.APPROVE, C.APPROVE_SECOND_BRANCH]
});
/** The roles table as a mocked staff module answers `rolesList` (each role with the switches it was seeded with). */
export const SEEDED_ROLES = Object.freeze([
  ...Object.entries(SEEDED_SWITCHES).map(([name, permissions]) => ({ name, displayName: name, permissions: [...permissions] })),
  { name: 'sales_rep', displayName: 'Sales rep', permissions: [] }
]);
export const switchesFor = (role: unknown): string[] => [...(SEEDED_SWITCHES[String(role ?? '').trim().toLowerCase()] ?? [])];

/** The person with the switches their role was seeded with, plus any `permissions` they already carry. */
export const withSwitches = <T extends { role?: string | null; permissions?: readonly string[] | null }>(p: T): T & { permissions: string[] } =>
  ({ ...p, permissions: [...new Set([...(p.permissions ?? []), ...switchesFor(p.role)])] });
