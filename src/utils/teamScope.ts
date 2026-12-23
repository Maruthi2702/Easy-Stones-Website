import type { Loose } from '../types/records.ts';
/**
 * Whose work a person sees and may act on, for every PEOPLE screen (visits, resources, follow-ups, calendars, goals,
 * Team Location, Locate now, Send Notification…). One rule, from the level the person's role holds for that screen
 * (src/utils/accessLevels.ts; design: the claude.ai Doc **Who sees whom**, https://claude.ai/artifact/6Stcvjbx6sz5YesCayZQRC):
 *
 *   own        only themselves
 *   people     themselves and everyone below them in Reports to (src/utils/orgChart.ts)
 *   locations  their teammates: everyone who works at one of their locations, by the REP's branch (owner's call,
 *              2026-10-31), not the customer's
 *   everyone   all staff
 *
 * `scopeOf(viewer, feature, staff)` is the one question every people screen and its server route ask, so the screen
 * and the server can't disagree. Place screens (Deliveries, Daily Report…) go by the record's branch and don't use it.
 *
 *   viewer's locations   their home and assigned locations ('*' = all locations, so My locations = everyone)
 *   a person's locations their location plus assigned locations; someone assigned '*' (an admin, the shared login) is
 *                        on no branch's team — only an all-locations viewer sees them
 *   teammates            everyone working at one of the viewer's locations, deactivated people included (their history
 *                        stays), and the viewer themselves — and, once SKIP_RULE_ON, minus anyone who SKIPS their
 *                        branch (their Reports to works at none of their locations) unless the viewer is above them
 *
 * A team is `ALL_PEOPLE` ('*', everyone) or a Set of user id strings.
 */
import { levelOf, atLeast, type HeldLevel } from './accessLevels.ts';
import { indexStaff, peopleBelow, skipsBranch, isAbove, type OrgIndex } from './orgChart.ts';

export const ALL_PEOPLE = '*';

const list = (v: unknown) => (Array.isArray(v) ? v : []);
const idOf = (person: Loose | null | undefined) => String(person?.id ?? person?._id ?? '');

/** The viewer's locations: `ALL_PEOPLE` for '*', else their assigned ones. */
export const viewerLocations = (viewer: Loose | null | undefined) => {
  const assigned = list(viewer?.assignedLocations).filter(Boolean);
  return assigned.includes('*') ? ALL_PEOPLE : assigned;
};

/** Where a staff member works: their location and assigned locations, '*' dropped. */
export const workLocationsOf = (person: Loose | null | undefined) =>
  [...new Set([person?.location, ...list(person?.assignedLocations)].filter((l) => l && l !== '*'))];

/**
 * The branches whose team a person is on: none when they're assigned '*', even
 * with a home location (owner's call, 2026-11-01: an admin's work stays out of a
 * branch manager's view). To put someone on a branch's team, assign them that
 * branch instead of All locations.
 */
export const teamLocationsOf = (person: Loose | null | undefined) =>
  list(person?.assignedLocations).includes('*') ? [] : workLocationsOf(person);

/**
 * The locations a viewer's people screens reach: their home and assigned locations (one way everywhere, 2026-12-23),
 * `ALL_PEOPLE` for '*'. A valid home location is always one of the assigned ones, so this only differs from
 * `viewerLocations` for an account saved with a home outside its Locations.
 */
export const reachLocations = (viewer: Loose | null | undefined) => {
  const assigned = viewerLocations(viewer);
  if (assigned === ALL_PEOPLE) return ALL_PEOPLE;
  const home = typeof viewer?.location === 'string' ? viewer.location.trim() : '';
  return [...new Set([...assigned, ...(home && home !== '*' ? [home] : [])])];
};

/**
 * The skip rule (phase 2 of the design): someone whose Reports to works at none of their locations is hidden from their
 * branch's My locations viewers. OFF until Krish turns it on after the phase 2 check, because filling in Reports to for
 * the Weekly Report (a regional manager → the sales director on All locations) would otherwise hide people at once.
 * scripts/access-levels-check.ts shows who it would hide from whom. Turning it on is this one line and a deploy.
 */
export const SKIP_RULE_ON = false;
export type ReachOptions = { skipRule?: boolean };

const indexOf = (staff: Loose[] | OrgIndex) => (Array.isArray(staff) ? indexStaff(staff) : staff);

/**
 * The viewer's teammates (see above): `ALL_PEOPLE` or a Set of ids, always holding the viewer. Someone who skips
 * their branch (orgChart.ts `skipsBranch`) is left out unless the viewer is above them in Reports to.
 */
export const teammatesOf = (viewer: Loose | null | undefined, staff: Loose[] = [], index?: OrgIndex, { skipRule = SKIP_RULE_ON }: ReachOptions = {}) => {
  const locations = reachLocations(viewer);
  if (locations === ALL_PEOPLE) return ALL_PEOPLE;
  const me = idOf(viewer);
  const org = skipRule ? index ?? indexStaff(list(staff) as Loose[]) : null;
  const ids = new Set(
    list(staff)
      .filter((p) => teamLocationsOf(p).some((l) => locations.includes(l)))
      .filter((p) => !org || idOf(p) === me || !skipsBranch(p, org) || isAbove(me, idOf(p), org))
      .map(idOf)
  );
  if (me) ids.add(me);
  return ids;
};

/** Themselves and everyone below them in Reports to: the My people team. */
export const myPeopleOf = (viewer: Loose | null | undefined, staff: Loose[] | OrgIndex = []) => {
  const me = idOf(viewer);
  const ids = peopleBelow(me, indexOf(staff));
  if (me) ids.add(me);
  return ids;
};

/**
 * Everything a viewer can reach, worked out once per request or screen: `locations` (teammates), `people` (My
 * people) and `me`. `teamAt(reach, level)` picks the team a level means. Rules that take a `team` accept this object
 * as well as the older ALL_PEOPLE / Set, which is read as the locations team.
 */
export type Reach = { kind: 'reach'; me: string; locations: typeof ALL_PEOPLE | Set<string>; people: Set<string> };

export const reachOf = (viewer: Loose | null | undefined, staff: Loose[] = [], options: ReachOptions = {}): Reach => {
  const index = indexStaff(list(staff) as Loose[]);
  return { kind: 'reach', me: idOf(viewer), locations: teammatesOf(viewer, staff, index, options), people: myPeopleOf(viewer, index) };
};

export const isReach = (v: unknown): v is Reach => Boolean(v) && typeof v === 'object' && (v as Reach).kind === 'reach';

/**
 * The team a level means, from a Reach (or an older team: ALL_PEOPLE / a Set, read as the locations team; then a
 * My people level falls back to only themselves, never wider).
 */
export const teamAt = (reach: unknown, level: HeldLevel, meId: unknown = ''): typeof ALL_PEOPLE | Set<string> => {
  const me = isReach(reach) ? reach.me : String(meId ?? '');
  const own = () => new Set(me ? [me] : []);
  if (level === 'none') return new Set();
  if (level === 'everyone') return ALL_PEOPLE;
  if (level === 'own') return own();
  if (isReach(reach)) return level === 'people' ? reach.people : reach.locations;
  if (level === 'locations') return reach === ALL_PEOPLE ? ALL_PEOPLE : reach instanceof Set ? reach as Set<string> : own();
  return own();
};

/**
 * THE question every people screen asks: whose work `viewer` reaches on `featureId` (accessLevels.ts FEATURES), as
 * ALL_PEOPLE or a Set of ids. A level of 'none' is an empty Set (the feature isn't on); 'own' is just them.
 */
export const scopeOf = (viewer: Loose | null | undefined, featureId: string, staff: Loose[] | Reach = [], options: ReachOptions = {}): typeof ALL_PEOPLE | Set<string> => {
  const level = levelOf(viewer, featureId);
  if (level === 'none' || level === 'own' || level === 'everyone') return teamAt(null, level, idOf(viewer));
  const reach = isReach(staff) ? staff : reachOf(viewer, staff, options);
  return teamAt(reach, level);
};

/** Whether the viewer's level for a feature reaches beyond themselves (My people or wider). */
export const seesOthers = (viewer: Loose | null | undefined, featureId: string) => atLeast(levelOf(viewer, featureId), 'people');

/** Whether `personId` is in `team`. */
export const inTeam = (team: '*' | ReadonlySet<string> | null | undefined, personId: unknown) =>
  team === ALL_PEOPLE || (Boolean(personId) && team instanceof Set && team.has(String(personId)));

/**
 * Whose work a viewer sees on the dashboard: their level for "See visits and
 * resources" (Users & Roles → Visits): Everyone (View all), My locations (View
 * branch), My people, or only themselves.
 */
export const visiblePeople = (viewer: Loose | null | undefined, staff: Loose[] = []) => scopeOf(viewer, 'visits_view', staff);

/**
 * Narrow `visible` to the dashboard's People and Location filters. Never
 * widens: a rep id outside `visible` is dropped, and an empty result stays
 * empty (it never falls back to everyone).
 *   reps     ids picked in the People filter; empty = everyone visible ("My team")
 *   location only people who work there
 */
export const narrowPeople = (visible: '*' | ReadonlySet<string>, { reps = [], location = '' }: Loose = {}, staff: Loose[] = []) => {
  const picked = list(reps).map(String).filter(Boolean);
  const loc = typeof location === 'string' ? location.trim() : '';
  if (!picked.length && (!loc || loc === '*')) return visible;

  let ids = picked.length
    ? new Set(picked.filter((id) => inTeam(visible, id)))
    : new Set(visible === ALL_PEOPLE ? list(staff).map(idOf) : visible);

  if (loc && loc !== '*') {
    const there = new Set(list(staff).filter((p) => workLocationsOf(p).includes(loc)).map(idOf));
    ids = new Set([...ids].filter((id) => there.has(id)));
  }
  return ids;
};

/**
 * The branches a viewer's People list may show headings for, from their level for
 * seeing visits: `ALL_PEOPLE` at Everyone, the locations they're assigned at My
 * locations, none at My people or Own (a My people list is grouped as "Other"…
 * by the person's own first branch, see branchHeadingFor).
 */
export const permittedBranches = (viewer: Loose | null | undefined): typeof ALL_PEOPLE | string[] => {
  const level = levelOf(viewer, 'visits_view');
  if (level === 'everyone') return ALL_PEOPLE;
  if (level === 'locations') {
    const locations = viewerLocations(viewer);
    return locations === ALL_PEOPLE ? ALL_PEOPLE : locations;
  }
  return [];
};

/**
 * The branch heading a person sits under in the viewer's People list: the
 * first branch they work at that the viewer may see ('' = "Other", e.g. an
 * all-locations login, only ever visible to someone with View all). A person
 * who works at two branches, one outside the viewer's access, sits under the
 * one the viewer may see.
 */
export const branchHeadingFor = (viewer: Loose | null | undefined, person: Loose | null | undefined): string => {
  const allowed = permittedBranches(viewer);
  const mine = workLocationsOf(person);
  if (allowed === ALL_PEOPLE || levelOf(viewer, 'visits_view') === 'people') return mine[0] || '';
  return mine.find((l) => allowed.includes(l)) || '';
};

/** The `reps` query value read from a request (`?reps=a,b`); `me` stands for the viewer. */
export const parseRepsParam = (value: unknown, viewerId: unknown) =>
  String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s === 'me' ? String(viewerId || '') : s))
    .filter(Boolean);

/**
 * The people a viewer is offered in the People filter, from the staff list:
 * everyone visible to them who could have logged something (staff, not
 * website customers). Unsorted; the screen groups them by branch.
 */
export const peopleOptions = (viewer: Loose | null | undefined, staff: Loose[] = []) => {
  const visible = visiblePeople(viewer, staff);
  return list(staff).filter((p) => inTeam(visible, idOf(p)));
};

/**
 * Calendars (2026-10-31): Users & Roles → Visits → Calendars ("Team calendar", `view_team_calendar`, is My
 * locations; My people is `view_people_calendar`) shows the calendars of the people the level reaches, read only.
 * Without either, only their own. A rep who skips their branch is hidden from that branch's managers here too
 * (decision 4, 2026-12-23).
 */
export const TEAM_CALENDAR = 'view_team_calendar';

/** Whether the viewer sees anyone's calendar but their own (My people or My locations). */
export const canSeeTeamCalendar = (viewer: Loose | null | undefined) => seesOthers(viewer, 'team_calendar');

/** Whose calendars a viewer may see: ALL_PEOPLE or a Set of ids, always holding the viewer. */
export const calendarPeople = (viewer: Loose | null | undefined, staff: Loose[] = []) => scopeOf(viewer, 'team_calendar', staff);
