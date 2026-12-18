/**
 * What each person's role lets them do, attached to staff lists (2026-12-18).
 *
 * `staffData.findUsers` answers with the person's role *name*; the receipt rules (src/utils/receiptApproval.ts) decide by
 * switches, never by a name, so a list of people they will judge has to carry each one's switches. One read of the roles
 * table per list, never one per person.
 */
import * as staffData from '../db/staff/index.ts';
import type { Loose } from '../types/records.ts';

/** Role name → its switches, as the roles table holds them now. */
export async function permissionsByRole(): Promise<Map<string, string[]>> {
  const roles = await staffData.rolesList();
  return new Map(roles.map((r) => [String(r.name ?? ''), Array.isArray(r.permissions) ? (r.permissions as string[]) : []]));
}

/** The same people, each with `permissions` from their role (none for a role that no longer exists). */
export function withPermissions<T extends { role?: string | null }>(
  people: readonly T[], byRole: ReadonlyMap<string, readonly string[]>
): (T & { permissions: string[] })[] {
  return people.map((p) => ({ ...p, permissions: [...(byRole.get(String(p.role ?? '')) ?? [])] }));
}

/** Read the roles once and attach them: for a route or job that has just loaded a staff list. */
export async function attachPermissions<T extends { role?: string | null }>(people: readonly T[]) {
  return withPermissions(people, await permissionsByRole());
}

/** Everyone on the staff list with their role's switches attached (the reminders, the digest and the notices read who approves what). */
export async function staffWithPermissions(select: string) {
  return attachPermissions((await staffData.findUsers({}, { select })) as Loose[]);
}
