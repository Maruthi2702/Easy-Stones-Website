// scopeOf and the reach behind it: every level, the skip rule, home + assigned locations, and the older team shapes.
import { describe, expect, it } from 'vitest';
import {
  ALL_PEOPLE, SKIP_RULE_ON, calendarPeople, canSeeTeamCalendar, isReach, myPeopleOf, permittedBranches, branchHeadingFor, reachLocations, reachOf,
  scopeOf, seesOthers, teamAt, teammatesOf, visiblePeople
} from './teamScope.ts';
import { canDeleteVisit, canModifyVisit, canSeeVisitLocation, visitViewScope } from './visitAccess.ts';

const person = (id: string, locs: string[], reportsToId: string | null = null, extra: Record<string, unknown> = {}) =>
  ({ _id: id, location: locs[0] === '*' ? '' : locs[0], assignedLocations: locs, reportsToId, ...extra });
// ceo (*) ← omar (Kent, Seattle) ← ben (Kent) ← ana, leo (Kent); cara (Seattle) ← omar; sam (Seattle, lead) ← cara; ivy (Seattle) ← sam;
// zoe (Puyallup) ← ceo (skips Puyallup); priya (Puyallup) ← omar.
const STAFF = [
  person('ceo', ['*']), person('omar', ['Kent', 'Seattle'], 'ceo'), person('ben', ['Kent'], 'omar'), person('ana', ['Kent'], 'ben'),
  person('leo', ['Kent'], 'ben'), person('cara', ['Seattle'], 'omar'), person('sam', ['Seattle'], 'cara'), person('ivy', ['Seattle'], 'sam'),
  person('zoe', ['Puyallup'], 'ceo'), person('priya', ['Puyallup'], 'omar')
];
const viewer = (id: string, permissions: string[], locs?: string[]) => {
  const p = STAFF.find((x) => x._id === id)!;
  return { id, permissions, assignedLocations: locs ?? p.assignedLocations, location: p.location };
};
const ids = (team: unknown) => (team === ALL_PEOPLE ? '*' : [...(team as Set<string>)].sort());

describe('scopeOf: one answer per level', () => {
  it('Own is only them; Off is nobody', () => {
    expect(ids(scopeOf(viewer('ana', []), 'visits_view', STAFF))).toEqual(['ana']);
    expect(ids(scopeOf(viewer('ana', []), 'visits_edit', STAFF))).toEqual([]);
  });

  it('My people is them and everyone below, however deep, wherever they work', () => {
    expect(ids(scopeOf(viewer('cara', ['view_people_visits']), 'visits_view', STAFF))).toEqual(['cara', 'ivy', 'sam']);
    expect(ids(scopeOf(viewer('omar', ['view_people_visits']), 'visits_view', STAFF))).toEqual(['ana', 'ben', 'cara', 'ivy', 'leo', 'omar', 'priya', 'sam']);
  });

  it('My locations is everyone working at their locations (by the person, not the customer)', () => {
    expect(ids(scopeOf(viewer('ben', ['view_branch_visits']), 'visits_view', STAFF))).toEqual(['ana', 'ben', 'leo', 'omar']);
  });

  it('Everyone, and My locations on All locations, are everyone', () => {
    expect(scopeOf(viewer('ana', ['view_all_visits']), 'visits_view', STAFF)).toBe(ALL_PEOPLE);
    expect(scopeOf(viewer('ceo', ['view_branch_visits']), 'visits_view', STAFF)).toBe(ALL_PEOPLE);
  });

  it('takes a prepared reach as well as the staff list', () => {
    const v = viewer('cara', ['view_people_visits']);
    expect(ids(scopeOf(v, 'visits_view', reachOf(v, STAFF)))).toEqual(['cara', 'ivy', 'sam']);
  });
});

const ON = { skipRule: true };

describe('skipping a level hides someone from their branch, never from their own line', () => {
  it('is off until it is turned on, so nobody’s access changes with this release', () => {
    expect(SKIP_RULE_ON).toBe(false);
    expect(ids(teammatesOf(viewer('priya', []), STAFF))).toEqual(['priya', 'zoe']);
  });

  it('hides Zoe (Puyallup, reports to the CEO) from Priya, Puyallup’s My locations manager', () => {
    expect(ids(teammatesOf(viewer('priya', []), STAFF, undefined, ON))).toEqual(['priya']);
    expect(ids(scopeOf(viewer('priya', ['view_branch_visits']), 'visits_view', STAFF, ON))).toEqual(['priya']);
  });

  it('hides a regional manager who reports to someone on All locations from the branch managers, too', () => {
    expect(ids(teammatesOf(viewer('ben', []), STAFF, undefined, ON))).toEqual(['ana', 'ben', 'leo']);
  });

  it('keeps her visible to the people above her in Reports to, and to everyone-level viewers', () => {
    const staff = [...STAFF, person('raj', ['Puyallup'], 'ceo'), person('kim', ['Puyallup'], 'raj')];
    // kim → raj (Puyallup): no skip; zoe skips. raj sees kim; a Puyallup manager above zoe sees zoe.
    // raj (Puyallup) reports to the CEO, so skips too; kim reports to raj, at the same branch, so stays
    expect(ids(teammatesOf(viewer('priya', []), staff, undefined, ON))).toEqual(['kim', 'priya']);
    expect(ids(teammatesOf({ id: 'raj', assignedLocations: ['Puyallup'] }, staff, undefined, ON))).toEqual(['kim', 'raj']); // priya reports to omar (Kent, Seattle): she skips Puyallup too
    expect(teammatesOf(viewer('ceo', []), staff, undefined, ON)).toBe(ALL_PEOPLE);
    // someone above a skipper at the same branch still sees them
    const line = [...STAFF, person('lee', ['Puyallup'], 'zoe')];
    expect(ids(teammatesOf({ id: 'zoe', assignedLocations: ['Puyallup'] }, line, undefined, ON))).toContain('lee');
    const above = [...STAFF, person('pat', ['Puyallup'], 'ceo'), person('rae', ['Kent'], 'pat')];
    expect(ids(teammatesOf({ id: 'pat', assignedLocations: ['Puyallup', 'Kent'] }, above, undefined, ON))).toContain('rae');
  });

  it('does not hide anyone when their manager is deactivated (they are flagged instead)', () => {
    const staff = STAFF.map((x) => (x._id === 'ceo' ? { ...x, isActive: false } : x));
    expect(ids(teammatesOf(viewer('priya', []), staff, undefined, ON))).toEqual(['priya', 'zoe']);
  });

  it('applies on the team calendar too (decision 4)', () => {
    expect(ids(scopeOf(viewer('priya', ['view_team_calendar']), 'team_calendar', STAFF, ON))).toEqual(['priya']);
    expect(ids(calendarPeople(viewer('priya', ['view_team_calendar']), STAFF))).toEqual(['priya', 'zoe']);
  });
});

describe('locations are home + assigned', () => {
  it('adds a home location that sits outside the assigned ones, and drops a "*" home', () => {
    expect(reachLocations({ assignedLocations: ['Kent'], location: 'Seattle' })).toEqual(['Kent', 'Seattle']);
    expect(reachLocations({ assignedLocations: ['Kent'], location: '*' })).toEqual(['Kent']);
    expect(reachLocations({ assignedLocations: ['*'], location: 'Kent' })).toBe(ALL_PEOPLE);
    expect(reachLocations({ assignedLocations: ['Kent'], location: 7 })).toEqual(['Kent']);
  });
});

describe('the older team shapes still work', () => {
  it('reads ALL_PEOPLE / a Set as the locations team, and never widens My people past themselves', () => {
    expect(teamAt('*', 'locations')).toBe(ALL_PEOPLE);
    expect(ids(teamAt(new Set(['a']), 'locations'))).toEqual(['a']);
    expect(ids(teamAt(new Set(['a', 'b']), 'people', 'me'))).toEqual(['me']);
    expect(ids(teamAt(undefined, 'locations', 'me'))).toEqual(['me']);
    expect(ids(teamAt(null, 'own', ''))).toEqual([]);
    expect(teamAt(null, 'everyone')).toBe(ALL_PEOPLE);
    expect(ids(teamAt(null, 'none'))).toEqual([]);
    expect(isReach({ kind: 'reach' })).toBe(true);
    expect(isReach(new Set())).toBe(false);
    expect(isReach(null)).toBe(false);
  });
});

describe('the screens that read the levels', () => {
  it('visiblePeople and calendarPeople follow their features', () => {
    expect(ids(visiblePeople(viewer('sam', ['view_people_visits']), STAFF))).toEqual(['ivy', 'sam']);
    expect(ids(calendarPeople(viewer('sam', ['view_people_calendar']), STAFF))).toEqual(['ivy', 'sam']);
    expect(canSeeTeamCalendar(viewer('sam', ['view_people_calendar']))).toBe(true);
    expect(canSeeTeamCalendar(viewer('sam', []))).toBe(false);
    expect(seesOthers(viewer('sam', ['view_team_calendar']), 'team_calendar')).toBe(true);
  });

  it('My people on visits: people options, People headings by the person’s own branch, no branch list', () => {
    const v = viewer('cara', ['view_people_visits']);
    expect(permittedBranches(v)).toEqual([]);
    expect(branchHeadingFor(v, STAFF.find((x) => x._id === 'ivy'))).toBe('Seattle');
    expect(visitViewScope(v)).toEqual({ kind: 'people' });
    expect(permittedBranches(viewer('ben', ['view_branch_visits']))).toEqual(['Kent']);
    expect(permittedBranches(viewer('ceo', ['view_branch_visits']))).toBe(ALL_PEOPLE);
    expect(permittedBranches(viewer('ben', ['view_all_visits']))).toBe(ALL_PEOPLE);
  });

  it('edit and delete each use their own level against the reach', () => {
    const v = { ...viewer('cara', ['edit_people_visits', 'delete_own_visits']) };
    const reach = reachOf(v, STAFF);
    expect(canModifyVisit(v, { createdBy: 'ivy' }, reach)).toBe(true);
    expect(canModifyVisit(v, { createdBy: 'ana' }, reach)).toBe(false);
    expect(canDeleteVisit(v, { createdBy: 'ivy' }, reach)).toBe(false);
    expect(canDeleteVisit(v, { createdBy: 'cara' }, reach)).toBe(true);
    expect(canModifyVisit(v, { createdBy: '' }, reach)).toBe(false);
    expect(canModifyVisit(v, null, reach)).toBe(false);
    expect(canModifyVisit(null, { createdBy: 'ivy' }, reach)).toBe(false);
  });

  it('My locations editing on All locations reaches even a visit with no author, as it always did', () => {
    const v = viewer('ceo', ['edit_branch_visits']);
    expect(canModifyVisit(v, {}, reachOf(v, STAFF))).toBe(true);
    expect(canModifyVisit(v, {}, '*')).toBe(true);
  });

  it('Where logged reaches the team the person sees visits at', () => {
    const people = viewer('cara', ['see_visit_locations', 'view_people_visits']);
    expect(canSeeVisitLocation(people, { createdBy: 'ivy' }, reachOf(people, STAFF))).toBe(true);
    expect(canSeeVisitLocation(people, { createdBy: 'ana' }, reachOf(people, STAFF))).toBe(false);
    const branch = viewer('ben', ['see_visit_locations', 'view_branch_visits']);
    expect(canSeeVisitLocation(branch, { createdBy: 'ana' }, reachOf(branch, STAFF))).toBe(true);
    expect(canSeeVisitLocation(branch, { createdBy: 'ivy' }, reachOf(branch, STAFF))).toBe(false);
  });

  it('myPeopleOf holds the viewer, and nobody else without reports', () => {
    expect(ids(myPeopleOf({ id: 'ana' }, STAFF))).toEqual(['ana']);
    expect(ids(myPeopleOf({}, STAFF))).toEqual([]);
  });
});
