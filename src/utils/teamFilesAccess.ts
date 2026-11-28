import type { Loose } from '../types/records.ts';
/**
 * Team Files permissions (2026-10-30). Team Files used to come with the
 * Dashboard (`view_dashboard`): anyone who could open it could upload,
 * rename and delete. It's its own Sales page now with two switches on its own
 * Users & Roles card:
 *
 *   View                — open the page, search, preview, download, copy a link
 *   Manage              — upload, add folders, rename, move, replace, pin and delete, in every folder
 *   Manage own location — the same, but only in the folders of the locations the person is assigned to
 *                         (src/utils/teamFilesScope.ts says which folder is whose)
 *
 * Manage and Manage own location both need View (a role with either alone can't open the page to use it).
 * Every role that held `view_dashboard` gets both once (TEAM_FILES_MIGRATION,
 * run by server.ts's ACTION_MIGRATIONS), so nobody loses what they had.
 *
 * Shared by the server (src/routes/teamFiles.ts), the side nav (navPins.js),
 * the page and Users & Roles (pagePermissions.ts). Design: the claude.ai
 * artifact **Team Files Page Canvas**
 * (https://claude.ai/artifact/NRBYg5zf4Ycw8NCuMrpd97).
 */

export const TEAM_FILES_PERMISSIONS = Object.freeze({
  VIEW: 'view_team_files',
  MANAGE: 'manage_team_files',
  MANAGE_LOCAL: 'manage_local_team_files'
});

const P = TEAM_FILES_PERMISSIONS;

export const ALL_TEAM_FILES_PERMISSIONS = Object.freeze(Object.values(P));

/** Roles that held the Dashboard get both switches once, on the next start. */
export const TEAM_FILES_MIGRATION = Object.freeze([
  // Everyone with the Dashboard reads Team Files and can change their own location's folder; whoever had Full access
  // to Users & Roles also gets Manage (every folder). An admin ticks Manage for any other role that should change Nation Wide.
  { from: 'view_dashboard', grant: [P.VIEW, P.MANAGE_LOCAL] },
  { from: 'manage_users', grant: [P.VIEW, P.MANAGE, P.MANAGE_LOCAL] }
]);

const permsOf = (user: Loose | null | undefined) => (Array.isArray(user?.permissions) ? user.permissions : []);
const has = (user: Loose | null | undefined, key: string) => permsOf(user).includes(key);

export const canViewTeamFiles = (user: Loose | null | undefined) => has(user, P.VIEW);
export const canManageTeamFiles = (user: Loose | null | undefined) => canViewTeamFiles(user) && has(user, P.MANAGE);
export const canManageLocalTeamFiles = (user: Loose | null | undefined) => canViewTeamFiles(user) && has(user, P.MANAGE_LOCAL);

/**
 * A role's permissions after a change on the Team Files card, keeping the
 * View rule: View off takes both Manage switches with it; either Manage on turns View on.
 */
export const withTeamFilesViewRule = (before: string[], after: string[]) => {
  const changed = ALL_TEAM_FILES_PERMISSIONS.some((key) => before.includes(key) !== after.includes(key));
  if (!changed) return after;
  if (before.includes(P.VIEW) && !after.includes(P.VIEW)) return after.filter((key: string) => key !== P.MANAGE && key !== P.MANAGE_LOCAL);
  if (!after.includes(P.VIEW) && (after.includes(P.MANAGE) || after.includes(P.MANAGE_LOCAL))) return [...after, P.VIEW];
  return after;
};
