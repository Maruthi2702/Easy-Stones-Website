import type { Loose } from '../types/records.ts';
/**
 * The org chart: who reports to whom, from each person's Reports to (Users & Roles → Edit user, `users.reports_to_id`).
 * Design: the claude.ai Doc **Who sees whom** (https://claude.ai/artifact/6Stcvjbx6sz5YesCayZQRC). Shared by the server
 * and the screens, so what the Org chart shows and what the server allows come from the same rules.
 *
 *   my people        you and everyone below you, however many levels down. Someone deactivated is passed through, so
 *                    a deactivated manager's people move up to that manager's own manager (decision 3, 2026-12-23).
 *   loops            Ana → Ben → Ana is refused when saved (`reportsToProblem`); if one slips in, every walk stops at
 *                    it and `loopIds` names who is in it.
 *   skipping a level someone whose saved Reports to is an active person who works at none of their locations
 *                    (`skipsBranch`). They are hidden from people who would see them only through My locations
 *                    (teamScope.ts) and stay visible to everyone above them in Reports to. Decided from the SAVED
 *                    Reports to: a deactivated manager is flagged, never rolled up into a skip.
 *
 * A person here is any staff record: `_id` or `id`, `reportsToId`, `isActive` or `active`, `location`,
 * `assignedLocations`.
 */

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const personId = (p: Loose | null | undefined) => String(p?.id ?? p?._id ?? '');
export const managerIdOf = (p: Loose | null | undefined) => {
  const v = p?.reportsToId;
  return v === undefined || v === null ? '' : String(v).trim();
};
export const isActivePerson = (p: Loose | null | undefined) => Boolean(p) && p!.isActive !== false && p!.active !== false;

/** Where someone works: home and assigned locations, '*' dropped. Someone on All locations works at no single branch. */
const workPlaces = (p: Loose | null | undefined): string[] => {
  const assigned = list(p?.assignedLocations).map(String).filter(Boolean);
  if (assigned.includes('*')) return [];
  return [...new Set([String(p?.location || ''), ...assigned].filter((l) => l && l !== '*'))];
};

export type OrgIndex = {
  byId: Map<string, Loose>;
  /** Direct reports by manager id (saved Reports to, deactivated people included). */
  reportsOf: Map<string, string[]>;
};

/** Index the staff list once; every other function takes it or builds it. */
export const indexStaff = (staff: readonly Loose[] = []): OrgIndex => {
  const byId = new Map<string, Loose>();
  const reportsOf = new Map<string, string[]>();
  for (const p of list(staff) as Loose[]) {
    const id = personId(p);
    if (!id) continue;
    byId.set(id, p);
  }
  for (const [id, p] of byId) {
    const m = managerIdOf(p);
    if (!m || m === id || !byId.has(m)) continue;
    const kids = reportsOf.get(m);
    if (kids) kids.push(id); else reportsOf.set(m, [id]);
  }
  return { byId, reportsOf };
};

const asIndex = (staffOrIndex: readonly Loose[] | OrgIndex): OrgIndex =>
  (Array.isArray(staffOrIndex) ? indexStaff(staffOrIndex) : staffOrIndex as OrgIndex);

/**
 * Everyone below `managerId`, however many levels down (not `managerId` themselves). Deactivated people are walked
 * through, so a deactivated manager's people still count as below that manager's own manager. Stops at loops.
 */
export const peopleBelow = (managerId: unknown, staffOrIndex: readonly Loose[] | OrgIndex): Set<string> => {
  const { reportsOf } = asIndex(staffOrIndex);
  const root = String(managerId ?? '');
  const out = new Set<string>();
  if (!root) return out;
  const stack = [...(reportsOf.get(root) || [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === root || out.has(id)) continue;
    out.add(id);
    for (const kid of reportsOf.get(id) || []) if (!out.has(kid)) stack.push(kid);
  }
  return out;
};

/** The line of managers above someone, nearest first, by saved Reports to (deactivated ones included). Stops at loops. */
export const chainAbove = (personIdValue: unknown, staffOrIndex: readonly Loose[] | OrgIndex): string[] => {
  const { byId } = asIndex(staffOrIndex);
  const start = String(personIdValue ?? '');
  const seen = new Set<string>([start]);
  const chain: string[] = [];
  let next = managerIdOf(byId.get(start));
  while (next && byId.has(next) && !seen.has(next)) {
    chain.push(next);
    seen.add(next);
    next = managerIdOf(byId.get(next));
  }
  return chain;
};

/** The manager someone's work goes to now: the nearest ACTIVE person up their line ('' when none). */
export const effectiveManagerOf = (personIdValue: unknown, staffOrIndex: readonly Loose[] | OrgIndex): string => {
  const index = asIndex(staffOrIndex);
  return chainAbove(personIdValue, index).find((id) => isActivePerson(index.byId.get(id))) || '';
};

/** The ids of everyone sitting on a Reports to loop. */
export const loopIds = (staffOrIndex: readonly Loose[] | OrgIndex): Set<string> => {
  const { byId } = asIndex(staffOrIndex);
  const inLoop = new Set<string>();
  const done = new Set<string>();
  for (const start of byId.keys()) {
    if (done.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let cur = start;
    while (cur && byId.has(cur) && !done.has(cur)) {
      if (onPath.has(cur)) {
        for (const id of path.slice(onPath.get(cur))) inLoop.add(id);
        break;
      }
      onPath.set(cur, path.length);
      path.push(cur);
      cur = managerIdOf(byId.get(cur));
    }
    for (const id of path) done.add(id);
  }
  return inLoop;
};

export type ReportsToProblem = 'self' | 'unknown' | 'inactive' | 'loop';

export const REPORTS_TO_MESSAGES: Readonly<Record<ReportsToProblem, string>> = Object.freeze({
  self: 'They can’t report to themselves',
  unknown: 'Pick someone from the list',
  inactive: 'That person is deactivated. Pick someone active.',
  loop: 'That would make a loop: that person already reports to them, directly or further up.'
});

/**
 * Why `personIdValue` can't report to `managerIdValue` (null when they can). Empty clears it and is always fine. Both
 * the Edit user form and the server ask this, so the screen and the server refuse the same things.
 */
export const reportsToProblem = (personIdValue: unknown, managerIdValue: unknown, staffOrIndex: readonly Loose[] | OrgIndex): ReportsToProblem | null => {
  const me = String(personIdValue ?? '');
  const next = String(managerIdValue ?? '').trim();
  if (!next) return null;
  if (next === me) return 'self';
  const index = asIndex(staffOrIndex);
  const manager = index.byId.get(next);
  if (!manager) return 'unknown';
  if (!isActivePerson(manager)) return 'inactive';
  if (me && chainAbove(next, index).includes(me)) return 'loop';
  return null;
};

/**
 * Whether someone skips their branch: their saved Reports to is an active person who works at none of their
 * locations (an All locations manager, like the CEO, works at none, so reporting to them always counts). Someone on
 * All locations sits on no branch, so they never skip one.
 */
export const skipsBranch = (person: Loose | null | undefined, staffOrIndex: readonly Loose[] | OrgIndex): boolean => {
  const mine = workPlaces(person);
  if (!mine.length) return false;
  const managerId = managerIdOf(person);
  if (!managerId) return false;
  const manager = asIndex(staffOrIndex).byId.get(managerId);
  if (!manager || !isActivePerson(manager)) return false;
  const theirs = workPlaces(manager);
  return !theirs.some((l) => mine.includes(l));
};

/** Whether `viewerId` is above `personIdValue` in Reports to. */
export const isAbove = (viewerId: unknown, personIdValue: unknown, staffOrIndex: readonly Loose[] | OrgIndex) =>
  Boolean(viewerId) && chainAbove(personIdValue, staffOrIndex).includes(String(viewerId));

export type OrgNode = { id: string; person: Loose; reports: OrgNode[]; below: number };

/**
 * The chart as a forest: the top is everyone whose Reports to is empty or points at nobody on the list, sorted by
 * name; the people under each are sorted the same way. Someone on a loop is shown once, at the point the loop is cut.
 * Deactivated people are left out; their reports hang under the next active manager up (or at the top).
 */
export const buildOrgTree = (staff: readonly Loose[] = [], nameOf: (p: Loose) => string = (p) => String(p?.displayName || p?.username || '')): OrgNode[] => {
  const active = (list(staff) as Loose[]).filter(isActivePerson);
  const index = indexStaff(staff);
  const activeIds = new Set(active.map(personId));
  const placed = new Set<string>();
  const kids = new Map<string, string[]>();
  const roots: string[] = [];
  for (const p of active) {
    const id = personId(p);
    const m = effectiveManagerOf(id, index);
    if (m && activeIds.has(m) && m !== id) {
      const arr = kids.get(m);
      if (arr) arr.push(id); else kids.set(m, [id]);
    } else roots.push(id);
  }
  // A loop has no top: cut each one at its first person by name, so nobody disappears from the chart.
  const loops = loopIds(index);
  const sortIds = (ids: string[]) => ids.sort((a, b) => nameOf(index.byId.get(a)!).localeCompare(nameOf(index.byId.get(b)!)) || a.localeCompare(b));
  const build = (id: string): OrgNode => {
    placed.add(id);
    const reports = sortIds([...(kids.get(id) || [])]).filter((k) => !placed.has(k)).map(build);
    const below = reports.reduce((n, r) => n + 1 + r.below, 0);
    return { id, person: index.byId.get(id)!, reports, below };
  };
  const forest = sortIds(roots).map(build);
  for (const id of sortIds([...activeIds].filter((x) => loops.has(x)))) if (!placed.has(id)) forest.push(build(id));
  return forest;
};
