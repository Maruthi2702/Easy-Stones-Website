import type { Loose } from '../types/records.ts';
/**
 * The phase 1 and 2 sign-off check (design: the claude.ai Doc **Who sees whom**, "Phased plan"), as a pure function
 * over the staff list with each person's role permissions; scripts/access-levels-check.ts feeds it the live list,
 * read-only, and prints the answer. Three questions:
 *
 *   changed     does anyone see anyone different from before levels arrived? (accessLegacy.ts against scopeOf) —
 *               phase 1 is done when this is empty
 *   skipHidden  if the skip rule were turned on (teamScope.ts SKIP_RULE_ON), who would be hidden from whom
 *   flags       who needs a Reports to and lacks one, whose manager is deactivated, who is on a loop
 */
import { legacyCalendarPeople, legacySwitchTeam, legacyTeammatesOf, legacyVisiblePeople } from './accessLegacy.ts';
import { ALL_PEOPLE, scopeOf, teammatesOf } from './teamScope.ts';
import { chainAbove, indexStaff, isActivePerson, loopIds, managerIdOf, personId, skipsBranch } from './orgChart.ts';
import type { OrgIndex } from './orgChart.ts';
import { atLeast, levelOf, usesMyPeople } from './accessLevels.ts';
import { WEEKLY_REPORT } from './weeklyReport.ts';

type Team = typeof ALL_PEOPLE | Set<string>;
export type AccessDifference = { viewer: string; feature: string; gained: string[]; lost: string[] };
export type SkipHidden = { person: string; hiddenFrom: string[] };
export type AccessFlags = { needsReportsTo: string[]; managerInactive: string[]; onLoop: string[]; skipping: string[] };
export type AccessCheck = { people: number; changed: AccessDifference[]; skipHidden: SkipHidden[]; flags: AccessFlags };

const membersOf = (team: Team, all: string[]) => (team === ALL_PEOPLE ? all : [...team]);
const diff = (before: Team, after: Team, all: string[]) => {
  const b = new Set(membersOf(before, all)); const a = new Set(membersOf(after, all));
  return { gained: [...a].filter((x) => !b.has(x)).sort(), lost: [...b].filter((x) => !a.has(x)).sort() };
};

/** Run the check. `staff` rows: { _id | id, permissions (the role's), location, assignedLocations, reportsToId, isActive }. */
export function checkAccess(staff: Loose[]): AccessCheck {
  const all = staff.map(personId).filter(Boolean);
  const active = staff.filter(isActivePerson);
  const changed: AccessDifference[] = [];
  for (const p of active) {
    const viewer = { ...p, id: personId(p) };
    const pairs: [string, Team, Team][] = [
      ['visits_view', legacyVisiblePeople(viewer, staff), scopeOf(viewer, 'visits_view', staff)],
      ['team_calendar', legacyCalendarPeople(viewer, staff), scopeOf(viewer, 'team_calendar', staff)]
    ];
    for (const [feature, key] of [['team_location', 'view_team_locations'], ['locate_now', 'locate_on_request'], ['send_notification', 'send_notifications']] as const) {
      pairs.push([feature, legacySwitchTeam(viewer, key, staff) ?? new Set<string>(), scopeOf(viewer, feature, staff)]);
    }
    for (const [feature, before, after] of pairs) {
      const d = diff(before, after, all);
      if (d.gained.length || d.lost.length) changed.push({ viewer: viewer.id, feature, ...d });
    }
  }

  const index = indexStaff(staff);
  const skipHidden: SkipHidden[] = [];
  for (const person of active) {
    if (!skipsBranch(person, index)) continue;
    const id = personId(person);
    const hiddenFrom = active
      .filter((v) => personId(v) !== id)
      .filter((v) => {
        const before = legacyTeammatesOf({ ...v, id: personId(v) }, staff);
        const after = teammatesOf({ ...v, id: personId(v) }, staff, index, { skipRule: true });
        return before !== ALL_PEOPLE && before.has(id) && after !== ALL_PEOPLE && !after.has(id);
      })
      .map(personId).sort();
    if (hiddenFrom.length) skipHidden.push({ person: id, hiddenFrom });
  }

  return { people: staff.length, changed, skipHidden, flags: accessFlags(staff, index) };
}

/**
 * Who the Users page flags (also the check script's third question): who needs a Reports to and lacks one, whose
 * manager is deactivated, who is on a loop, and who skips their branch manager. Reports to is needed by Weekly Report
 * writers and by anyone at a location of a My people manager (decision 2), except that manager's own managers and
 * people on All locations (the top of the company). Deactivated people are never flagged.
 */
export function accessFlags(staff: Loose[], index: OrgIndex = indexStaff(staff)): AccessFlags {
  const active = staff.filter(isActivePerson);
  // A My people manager's locations, and who sits above them (their own managers never need to report to them).
  const peopleManagers = active.filter((v) => usesMyPeople(v.permissions));
  const peopleManagersAt = new Set(peopleManagers.flatMap((v) => [v.location, ...(v.assignedLocations || [])]).filter((l) => l && l !== '*'));
  const aboveThem = new Set(peopleManagers.flatMap((v) => chainAbove(personId(v), index)));
  const allLocations = (p: Loose) => Array.isArray(p.assignedLocations) && p.assignedLocations.includes('*');
  const needsReportsTo = active.filter((p) => !managerIdOf(p) && (
    (Array.isArray(p.permissions) && p.permissions.includes(WEEKLY_REPORT.WRITE)) ||
    (!usesMyPeople(p.permissions) && !allLocations(p) && !aboveThem.has(personId(p)) &&
      [p.location, ...(p.assignedLocations || [])].some((l) => peopleManagersAt.has(l)))
  )).map(personId).sort();
  const managerInactive = active.filter((p) => { const m = index.byId.get(managerIdOf(p)); return Boolean(m) && !isActivePerson(m); }).map(personId).sort();
  const loops = loopIds(index);
  const onLoop = active.map(personId).filter((id) => loops.has(id)).sort();
  // Skipping only counts where there is a branch manager to skip: someone else at their location who sees by
  // location (My locations) on a people screen, and isn't below them.
  const placesOf = (p: Loose) => [p.location, ...(p.assignedLocations || [])].filter((l) => l && l !== '*');
  const branchViewers = active.filter((v) => !allLocations(v) && (atLeast(levelOf(v, 'visits_view'), 'locations') || atLeast(levelOf(v, 'team_calendar'), 'locations')));
  const skipping = active.filter((p) => skipsBranch(p, index) && branchViewers.some((v) =>
    personId(v) !== personId(p) && placesOf(v).some((l) => placesOf(p).includes(l)) && !chainAbove(personId(v), index).includes(personId(p))
  )).map(personId).sort();
  return { needsReportsTo, managerInactive, onLoop, skipping };
}
