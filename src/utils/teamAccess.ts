import type { Loose } from '../types/records.ts';
/**
 * Team access (2026-10-16): a manager or director sees the people at their
 * own locations on the Users page, with who is online, and can deactivate,
 * reactivate or unlock them — nothing else. Add, edit, delete, passwords and
 * Roles & Permissions stay with the roles given those actions
 * (src/utils/usersAccess.ts).
 *
 * Two things decide who a team member can act on, both set by an admin:
 *   - the role's **manageableRoles** (Roles & Permissions → the role's "People
 *     they can manage") — nobody else's role is ever reachable;
 *   - **locations**: every one of the person's locations must be one of the
 *     manager's (a person who also works at a branch the manager doesn't have
 *     stays with the admin, since deactivating them would reach past it).
 * Never themselves, and never someone whose role holds Full access (`manage_users`) — decided by that
 * switch, never by a role's name (2026-12-18; it used to be the role called admin).
 *
 * Shared by the server routes (src/services/teamAccess.ts) and the screens,
 * so what a button offers is what the server accepts.
 */

import { canOpenArea, FULL_ACCESS } from './usersAccess.ts';

export const TEAM_PERMISSION = 'manage_team_users';

const has = (user: Loose | null | undefined, perm: string) => !!user?.permissions?.includes(perm);
const roleKey = (role: unknown) => String(role || '').trim().toLowerCase();

/** Team access only — the narrower view. Any Users action of their own wins over it. */
export const hasTeamUserAccess = (user: Loose | null | undefined) => has(user, TEAM_PERMISSION) && !canOpenArea(user, 'users');

/** Opens the Users page. */
export const canOpenUsersPage = (user: Loose | null | undefined) => canOpenArea(user, 'users') || has(user, TEAM_PERMISSION);

/** The roles a team manager may never act on: those holding Full access (Users & Roles: it holds every Users action). `roles` are role records ({ name, permissions }). */
export const protectedRoleNames = (roles: Loose[] | null | undefined): string[] =>
  (Array.isArray(roles) ? roles : []).filter((r) => Array.isArray(r?.permissions) && r.permissions.includes(FULL_ACCESS)).map((r) => roleKey(r.name));

/** True when every location of `target` is one of `manager`'s. */
export const locationsWithin = (managerLocations: unknown, targetLocations: unknown) => {
  const mine = Array.isArray(managerLocations) ? managerLocations : [];
  const theirs = Array.isArray(targetLocations) ? targetLocations : [];
  if (mine.includes('*')) return true;
  if (theirs.length === 0 || theirs.includes('*')) return false;
  return theirs.every((loc) => mine.includes(loc));
};

/**
 * Whether `manager` may act on `target`.
 * manager: { id, assignedLocations }; target: { _id, role, assignedLocations }; protectedRoles: protectedRoleNames(...).
 * Without a protectedRoles list nobody is reachable (fail closed).
 */
export const canManageMember = ({ manager, manageableRoles, protectedRoles, target }: Loose) => {
  if (!manager || !target) return false;
  if (String(target._id) === String(manager.id)) return false;
  const role = roleKey(target.role);
  if (!role || !Array.isArray(protectedRoles) || protectedRoles.map(roleKey).includes(role)) return false;
  const allowed = (Array.isArray(manageableRoles) ? manageableRoles : []).map(roleKey);
  if (!allowed.includes(role)) return false;
  return locationsWithin(manager.assignedLocations, target.assignedLocations);
};

/** What the team page may read of a user: no tokens, no hashes. */
export const TEAM_USER_FIELDS = [
  'username', 'displayName', 'email', 'role', 'location', 'assignedLocations', 'joiningDate',
  'isActive', 'deactivatedAt', 'mustChangePassword', 'loginAttempts', 'lockUntil',
  'lastSeenAt', 'lastLoginAt', 'createdAt'
].join(' ');

/** Normalised, de-duplicated role names for a role's saved manageableRoles. */
export const cleanManageableRoles = (value: unknown, ownRole: unknown, protectedRoles: readonly string[]) => {
  if (!Array.isArray(value)) return [];
  const own = roleKey(ownRole);
  const never = (Array.isArray(protectedRoles) ? protectedRoles : []).map(roleKey);
  return [...new Set(value.map(roleKey).filter((r) => r && !never.includes(r) && r !== own))];
};
