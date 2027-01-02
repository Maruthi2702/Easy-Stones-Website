import type { Loose } from '../types/records.ts';
import { levelOf } from './accessLevels.ts';
import { teamAt, isReach } from './teamScope.ts';
/**
 * Who may add, see, change and delete visits (and resources, which follow the
 * same rules), decided by the permissions on the person's role (Users & Roles
 * → Visits) rather than by role name, so any of it can be granted to any role.
 *
 *   add_visits           → log visits and add resources
 *
 *   view_all_visits      → everyone's visits on the dashboard
 *   view_branch_visits   → the visits of everyone working at the person's
 *                          assigned locations ('*' = all) — by the REP's
 *                          branch, not the customer's (2026-10-31)
 *   neither              → only the visits they logged themselves
 *
 *   edit_own_visits      → edit visits they logged themselves
 *   edit_branch_visits   → edit visits logged by anyone at their locations
 *   edit_all_visits      → edit anyone's
 *   delete_own_visits    → delete visits they logged themselves
 *   delete_branch_visits → delete visits logged by anyone at their locations
 *   delete_all_visits    → delete anyone's
 *
 * Each of See, Edit and Delete is one access level (src/utils/accessLevels.ts: own, My people, My locations,
 * everyone). The switches above ARE those levels; My people added view_ / edit_ / delete_people_visits (2026-12-23).
 * "Anyone at their locations" / "their people" come from teamScope.ts: pass `team` as reachOf(viewer, staff) (or
 * the older teammatesOf answer, ALL_PEOPLE or a Set of user ids, which is read as the locations team).
 *
 * The server enforces all of it (requirePermission/requireAnyPermission on the
 * visit and resource routes, visiblePeople in teamScope.js for viewing,
 * canModifyVisit on PUT and canDeleteVisit on DELETE); the dashboard and
 * customer page call the same functions to decide what to show and which
 * buttons to offer, so the two can't drift apart.
 */
export const VISIT_PERMISSIONS = Object.freeze({
  ADD: 'add_visits',
  EDIT_OWN: 'edit_own_visits',
  DELETE_OWN: 'delete_own_visits',
  VIEW_ALL: 'view_all_visits',
  VIEW_BRANCH: 'view_branch_visits',
  EDIT_ALL: 'edit_all_visits',
  EDIT_BRANCH: 'edit_branch_visits',
  DELETE_ALL: 'delete_all_visits',
  DELETE_BRANCH: 'delete_branch_visits',
  SEE_LOCATION: 'see_visit_locations',
  VIEW_PEOPLE: 'view_people_visits',
  EDIT_PEOPLE: 'edit_people_visits',
  DELETE_PEOPLE: 'delete_people_visits'
});

const permsOf = (user: Loose | null | undefined) => (Array.isArray(user?.permissions) ? user.permissions : []);
const locationsOf = (user: Loose | null | undefined) =>
  (Array.isArray(user?.assignedLocations) ? user.assignedLocations.filter(Boolean) : []);

/**
 * Which branches' visits a person sees, from their level for seeing visits:
 *   { kind: 'all' } | { kind: 'branches', locations } | { kind: 'people' } | { kind: 'own' }.
 * Everyone wins over My locations; a '*' branch assignment counts as all. `user` is { permissions, assignedLocations }.
 */
type VisitViewScope = {kind: 'all'} | {kind: 'branches'; locations: string[]} | {kind: 'people'} | {kind: 'own'};

export const visitViewScope = (user: Loose | null | undefined): VisitViewScope => {
  const level = levelOf(user, 'visits_view');
  if (level === 'everyone') return { kind: 'all' };
  if (level === 'locations') {
    const locations = locationsOf(user);
    return locations.includes('*') ? { kind: 'all' } : { kind: 'branches', locations };
  }
  if (level === 'people') return { kind: 'people' };
  return { kind: 'own' };
};

/** Whether `user` may log a visit or add a resource. */
export const canAddVisit = (user: Loose | null | undefined) => permsOf(user).includes(VISIT_PERMISSIONS.ADD);

// The level the role holds for the action (accessLevels.ts) picks the team it reaches: everyone, My locations
// (the locations team), My people, or only their own. `team` is reachOf(viewer, staff) or an older team.
const mayActOn = (user: Loose | null | undefined, visit: Loose | null | undefined, team: unknown, featureId: string) => {
  if (!user || !visit) return false;
  const level = levelOf(user, featureId);
  if (level === 'none') return false;
  if (level === 'everyone') return true;
  const userId = String(user.id ?? user._id ?? '');
  const author = visit.createdBy ? String(visit.createdBy) : '';
  const reached = teamAt(team, level, userId);
  if (reached === '*') return true;
  if (!author) return false;
  return (Boolean(userId) && author === userId) || reached.has(author);
};

/** Every permission that can allow editing some visit — the routes' cheap first gate. */
export const ANY_EDIT_VISIT_PERMISSIONS = Object.freeze([VISIT_PERMISSIONS.EDIT_ALL, VISIT_PERMISSIONS.EDIT_OWN, VISIT_PERMISSIONS.EDIT_BRANCH, VISIT_PERMISSIONS.EDIT_PEOPLE]);
/** Every permission that can allow deleting some visit. */
export const ANY_DELETE_VISIT_PERMISSIONS = Object.freeze([VISIT_PERMISSIONS.DELETE_ALL, VISIT_PERMISSIONS.DELETE_OWN, VISIT_PERMISSIONS.DELETE_BRANCH, VISIT_PERMISSIONS.DELETE_PEOPLE]);

/**
 * Whether `user` may edit `visit` ({ createdBy }), given the user's `team`
 * (reachOf / teammatesOf in teamScope.ts). `user` is { id | _id, permissions }.
 */
export const canModifyVisit = (user: Loose | null | undefined, visit: Loose | null | undefined, team?: unknown) => mayActOn(user, visit, team, 'visits_edit');

/** Whether `user` may delete `visit` — same shape as canModifyVisit, with the delete level. */
export const canDeleteVisit = (user: Loose | null | undefined, visit: Loose | null | undefined, team?: unknown) => mayActOn(user, visit, team, 'visits_delete');

/**
 * Whether `user` may see where `visit` ({ createdBy }) was logged (src/utils/visitLocation.ts).
 * The person who logged it always can; otherwise it takes the Users & Roles switch
 * "See where visits were logged" and follows the team rule: only visits logged by the
 * viewer's team (teammatesOf in teamScope.ts: '*' or a Set of user ids).
 */
export const canSeeVisitLocation = (user: Loose | null | undefined, visit: Loose | null | undefined, team?: unknown) => {
  if (!user || !visit) return false;
  const author = visit.createdBy ? String(visit.createdBy) : '';
  const userId = String(user.id ?? user._id ?? '');
  if (author && userId && author === userId) return true;
  if (!permsOf(user).includes(VISIT_PERMISSIONS.SEE_LOCATION)) return false;
  // The switch reaches the team the person SEES visits at: My locations' team, or My people's (never wider than
  // the locations team it always used, since a viewer only sees what visits_view lets them).
  const level = levelOf(user, 'visits_view');
  const reached = isReach(team) ? teamAt(team, level === 'people' ? 'people' : 'locations') : team;
  return reached === '*' || (Boolean(author) && reached instanceof Set && reached.has(author));
};
