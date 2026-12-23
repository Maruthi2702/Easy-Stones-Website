// Phase 1's promise: nobody's access changes. Every switch a role holds today maps to one level, so for any staff list
// and any set of today's switches, the new rules (accessLevels.ts + scopeOf) reach exactly the people the old ones did
// (accessLegacy.ts, the rules as they were on main at 5a083bc). Checked on thousands of generated companies, plus the two
// ways the answers can differ on purpose, each named.
import { describe, expect, it } from 'vitest';
import {
  legacyCalendarPeople, legacyCanDeleteVisit, legacyCanModifyVisit, legacyCanViewGoals, legacyCanViewTeamGoals, legacySwitchTeam,
  legacyTeammatesOf, legacyVisiblePeople
} from './accessLegacy.ts';
import { ALL_PEOPLE, calendarPeople, reachOf, scopeOf, teammatesOf, visiblePeople } from './teamScope.ts';
import { canDeleteVisit, canModifyVisit } from './visitAccess.ts';
import { canViewGoals, canViewTeamGoals } from './salesGoals.ts';
import { canViewTeamLocations } from './locationTracking.ts';
import { canLocateOnRequest } from './locationRequests.ts';
import { canSendNotifications } from './pushSend.ts';

// A small deterministic random source, so a failure can be replayed.
const rng = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const LOCS = ['Kent', 'Seattle', 'Puyallup', 'Tri-Cities'];
const OLD_SWITCHES = [
  'view_branch_visits', 'view_all_visits', 'edit_own_visits', 'edit_branch_visits', 'edit_all_visits', 'delete_own_visits',
  'delete_branch_visits', 'delete_all_visits', 'view_team_calendar', 'view_goals', 'view_team_goals', 'set_sales_goals',
  'view_team_locations', 'locate_on_request', 'send_notifications'
];
const same = (a: unknown, b: unknown) => (a === ALL_PEOPLE || b === ALL_PEOPLE ? a === b : [...(a as Set<string>)].sort().join() === [...(b as Set<string>)].sort().join());

const company = (seed: number) => {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const n = 3 + Math.floor(r() * 12);
  const staff = Array.from({ length: n }, (_, i) => {
    const all = r() < 0.15;
    const assigned = all ? ['*'] : [...new Set(Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(LOCS)))];
    // A valid home is one of the assigned ones (homeLocationOf), or none.
    const location = all ? (r() < 0.5 ? pick(LOCS) : '') : (r() < 0.8 ? pick(assigned) : '');
    return {
      _id: `u${i}`, assignedLocations: assigned, location, isActive: r() > 0.1,
      // Reports to may be filled in; the skip rule is off in this release, so it must change nothing.
      reportsToId: r() < 0.6 ? `u${Math.floor(r() * n)}` : null,
      permissions: OLD_SWITCHES.filter(() => r() < 0.3)
    };
  });
  return { staff, r, pick };
};

describe('phase 1: the same access before and after, for every role', () => {
  it('sees the same people on every people screen, and may edit and delete the same visits', () => {
    let checks = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const { staff, r, pick } = company(seed);
      for (const v of staff) {
        const viewer = { ...v, id: v._id };
        const label = `seed ${seed}, viewer ${v._id} ${JSON.stringify(v.permissions)} ${JSON.stringify(v.assignedLocations)}`;
        expect(same(teammatesOf(viewer, staff), legacyTeammatesOf(viewer, staff)), label).toBe(true);
        expect(same(visiblePeople(viewer, staff), legacyVisiblePeople(viewer, staff)), label).toBe(true);
        expect(same(calendarPeople(viewer, staff), legacyCalendarPeople(viewer, staff)), label).toBe(true);
        for (const [feature, key] of [['team_location', 'view_team_locations'], ['locate_now', 'locate_on_request'], ['send_notification', 'send_notifications']]) {
          const old = legacySwitchTeam(viewer, key, staff);
          if (old) expect(same(scopeOf(viewer, feature, staff), old), `${label} ${feature}`).toBe(true);
          else expect(scopeOf(viewer, feature, staff), `${label} ${feature}`).toEqual(new Set());
        }
        expect(canViewTeamLocations(viewer)).toBe(v.permissions.includes('view_team_locations'));
        expect(canLocateOnRequest(viewer)).toBe(v.permissions.includes('locate_on_request'));
        expect(canSendNotifications(viewer)).toBe(v.permissions.includes('send_notifications'));
        expect(canViewGoals(viewer), label).toBe(legacyCanViewGoals(viewer));
        expect(canViewTeamGoals(viewer), label).toBe(legacyCanViewTeamGoals(viewer));
        if (legacyCanViewTeamGoals(viewer)) expect(same(scopeOf(viewer, 'sales_goals', staff), legacyTeammatesOf(viewer, staff)), label).toBe(true);
        const reach = reachOf(viewer, staff);
        const oldTeam = legacyTeammatesOf(viewer, staff);
        for (let k = 0; k < 6; k++) {
          const visit = r() < 0.1 ? {} : { createdBy: pick(staff)._id };
          expect(canModifyVisit(viewer, visit, reach), `${label} edit ${visit.createdBy}`).toBe(legacyCanModifyVisit(viewer, visit, oldTeam));
          expect(canDeleteVisit(viewer, visit, reach), `${label} delete ${visit.createdBy}`).toBe(legacyCanDeleteVisit(viewer, visit, oldTeam));
          // The older team shape the routes used to pass still gives the old answer.
          expect(canModifyVisit(viewer, visit, oldTeam)).toBe(legacyCanModifyVisit(viewer, visit, oldTeam));
          checks++;
        }
      }
    }
    expect(checks).toBeGreaterThan(10_000);
  });
});

describe('the two ways the answer can differ, on purpose', () => {
  it('a home location saved outside the person’s Locations now counts (locations are home + assigned)', () => {
    const staff = [{ _id: 'm', assignedLocations: ['Kent'], location: 'Seattle' }, { _id: 's', assignedLocations: ['Seattle'], location: 'Seattle' }];
    const viewer = { id: 'm', assignedLocations: ['Kent'], location: 'Seattle', permissions: ['view_branch_visits'] };
    expect(legacyVisiblePeople(viewer, staff)).toEqual(new Set(['m']));
    expect(visiblePeople(viewer, staff)).toEqual(new Set(['m', 's']));
  });

  it('the skip rule, which is off in this release, hides someone who reports past their branch', () => {
    const staff = [
      { _id: 'ceo', assignedLocations: ['*'] }, { _id: 'mgr', assignedLocations: ['Kent'], location: 'Kent' },
      { _id: 'rep', assignedLocations: ['Kent'], location: 'Kent', reportsToId: 'ceo' }
    ];
    const viewer = { id: 'mgr', assignedLocations: ['Kent'], location: 'Kent', permissions: ['view_branch_visits'] };
    expect(visiblePeople(viewer, staff)).toEqual(new Set(['mgr', 'rep']));
    expect(scopeOf(viewer, 'visits_view', staff, { skipRule: true })).toEqual(new Set(['mgr']));
  });
});
