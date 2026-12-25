import type { Loose } from '../types/records.ts';
/**
 * The access rules exactly as they were on main at 5a083bc (2026-12-23), before access levels (accessLevels.ts) and
 * scopeOf (teamScope.ts) replaced them. Frozen on purpose and used by two things only:
 *   - accessParity.test.ts, which proves every role reaches exactly the same people before and after, and
 *   - scripts/access-levels-check.ts, the read-only check Krish signs phase 1 off with, on the live staff list.
 * Nothing in the app reads this file (accessGuard.test.ts fails if a screen or route imports it). Delete it, the test
 * and the script once phase 1 is signed off.
 */
type Team = '*' | Set<string>;
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v : []);
const idOf = (p: Loose | null | undefined) => String(p?.id ?? p?._id ?? '');
const perms = (u: Loose | null | undefined): string[] => (Array.isArray(u?.permissions) ? u.permissions : []);

const viewerLocations = (viewer: Loose | null | undefined) => {
  const assigned = list(viewer?.assignedLocations).filter(Boolean) as unknown as string[];
  return assigned.includes('*') ? '*' : assigned;
};
const workLocationsOf = (p: Loose | null | undefined) =>
  [...new Set([p?.location, ...list(p?.assignedLocations)].filter((l) => l && l !== '*'))] as string[];
const teamLocationsOf = (p: Loose | null | undefined) => (list(p?.assignedLocations).includes('*' as never) ? [] : workLocationsOf(p));

export const legacyTeammatesOf = (viewer: Loose | null | undefined, staff: Loose[] = []): Team => {
  const locations = viewerLocations(viewer);
  if (locations === '*') return '*';
  const ids = new Set(list(staff).filter((p) => teamLocationsOf(p).some((l) => locations.includes(l))).map(idOf));
  const me = idOf(viewer);
  if (me) ids.add(me);
  return ids;
};

const own = (viewer: Loose | null | undefined): Team => { const me = idOf(viewer); return new Set(me ? [me] : []); };

export const legacyVisiblePeople = (viewer: Loose | null | undefined, staff: Loose[] = []): Team => {
  const p = perms(viewer);
  if (p.includes('view_all_visits')) return '*';
  if (p.includes('view_branch_visits')) return list(viewer?.assignedLocations).includes('*' as never) ? '*' : legacyTeammatesOf(viewer, staff);
  return own(viewer);
};

export const legacyCalendarPeople = (viewer: Loose | null | undefined, staff: Loose[] = []): Team =>
  (perms(viewer).includes('view_team_calendar') ? legacyTeammatesOf(viewer, staff) : own(viewer));

const mayActOn = (user: Loose | null | undefined, visit: Loose | null | undefined, team: unknown, { all, own: o, branch }: Record<string, string>) => {
  if (!user || !visit) return false;
  const p = perms(user);
  if (p.includes(all)) return true;
  const userId = String(user.id ?? user._id ?? '');
  const author = visit.createdBy ? String(visit.createdBy) : '';
  if (p.includes(o) && userId && author === userId) return true;
  if (p.includes(branch)) return team === '*' || (Boolean(author) && team instanceof Set && team.has(author));
  return false;
};
export const legacyCanModifyVisit = (u: Loose | null | undefined, v: Loose | null | undefined, team?: unknown) =>
  mayActOn(u, v, team, { all: 'edit_all_visits', own: 'edit_own_visits', branch: 'edit_branch_visits' });
export const legacyCanDeleteVisit = (u: Loose | null | undefined, v: Loose | null | undefined, team?: unknown) =>
  mayActOn(u, v, team, { all: 'delete_all_visits', own: 'delete_own_visits', branch: 'delete_branch_visits' });

export const legacyCanViewGoals = (u: Loose | null | undefined) => ['view_goals', 'view_team_goals', 'set_sales_goals'].some((k) => perms(u).includes(k));
export const legacyCanViewTeamGoals = (u: Loose | null | undefined) => ['view_team_goals', 'set_sales_goals'].some((k) => perms(u).includes(k));

/** The team a key-gated people screen reached: the teammates with its switch, nothing without. */
export const legacySwitchTeam = (viewer: Loose | null | undefined, key: string, staff: Loose[] = []): Team | null =>
  (perms(viewer).includes(key) ? legacyTeammatesOf(viewer, staff) : null);
