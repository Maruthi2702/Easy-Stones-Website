import type { Loose } from '../types/records.ts';
/**
 * Access levels: the one list of "whose work" switches (design: claude.ai Doc **Who sees whom: one rule for the whole
 * app**, https://claude.ai/artifact/6Stcvjbx6sz5YesCayZQRC, the mixed model Krish chose on 2026-12-23).
 *
 * Every people feature (a screen or action about someone's work) has one level per role:
 *   own        your own work
 *   people     you and everyone below you in Reports to, however many levels down (src/utils/orgChart.ts)
 *   locations  everyone who works at your locations (home + assigned; All locations = everyone)
 *   everyone   all staff
 *
 * A level is stored the way switches always were: permission keys on the role. Today's switches ARE the levels
 * (View branch = my locations, View all = everyone…), so no role's access changed when this list arrived. "My people"
 * added one new key per feature. The role holds the chosen level's key and every lower level's key (`keysFor`), so code
 * that still checks a lower key on its own keeps working; the level a role is at is the highest one it holds
 * (`levelOf`). Nothing here reads a role's name.
 *
 * A feature added later goes in FEATURES with its keys; its rule asks `scopeOf(viewer, '<id>', staff)` (teamScope.ts),
 * and the Roles & Permissions card shows its picker on every role, at its lowest level until an admin picks another.
 * `accessLevels.test.ts` fails if a feature's key has no switch on its card, and `accessGuard.test.ts` fails if a
 * screen decides whose work someone sees another way.
 */

export const LEVELS = Object.freeze(['own', 'people', 'locations', 'everyone'] as const);
export type Level = typeof LEVELS[number];
/** What a role holds for a feature: a level, or 'none' (the feature's actions aren't on at all). */
export type HeldLevel = Level | 'none';

export const LEVEL_LABELS: Readonly<Record<HeldLevel, string>> = Object.freeze({
  none: 'Off',
  own: 'Own',
  people: 'My people',
  locations: 'My locations',
  everyone: 'Everyone'
});

export const LEVEL_HINTS: Readonly<Record<HeldLevel, string>> = Object.freeze({
  none: 'Not at all',
  own: 'Only their own',
  people: 'Theirs and everyone below them in Reports to',
  locations: 'Everyone who works at their locations',
  everyone: 'Everyone in the company'
});

const RANK: Readonly<Record<HeldLevel, number>> = Object.freeze({ none: 0, own: 1, people: 2, locations: 3, everyone: 4 });

export const levelRank = (level: HeldLevel) => RANK[level] ?? 0;
/** Whether `held` reaches at least `wanted`. */
export const atLeast = (held: HeldLevel, wanted: HeldLevel) => levelRank(held) >= levelRank(wanted);

export type AccessFeature = {
  /** What rules pass to levelOf / scopeOf. Never changes. */
  id: string;
  /** The Roles & Permissions card (pagePermissions.ts `id`) the picker sits on. */
  card: string;
  /** What the picker is labelled. */
  label: string;
  /** The same in a word or two, for the card's summary pills. */
  short: string;
  /**
   * The level a role is at with none of `keys`: 'own' when everyone always sees their own (seeing visits), 'none' when
   * the feature is an action that must be switched on (editing, deleting).
   */
  base: 'own' | 'none';
  /** The permission key that holds each level. A level with no key isn't offered. */
  keys: Readonly<Partial<Record<Level, string>>>;
  /**
   * Other switches that, held on their own, put the role at a level (Set goals has always included Team goals).
   * Only used when no key in `keys` reaches higher.
   */
  impliedBy?: Readonly<Record<string, Level>>;
  /** A line under the picker. */
  note?: string;
};

/**
 * The people features, in the order the cards show them. Place screens (Daily Report, Payments, Deliveries,
 * Check-In Log, Team Files, Holds) aren't here: they go by the record's branch against your locations, so they only
 * ever offer my locations or everyone, and that comes from the person's Locations, not a switch.
 */
export const FEATURES: readonly AccessFeature[] = Object.freeze([
  {
    id: 'visits_view', card: 'visits', label: 'See visits and resources', short: 'See', base: 'own',
    keys: { people: 'view_people_visits', locations: 'view_branch_visits', everyone: 'view_all_visits' },
    note: 'The dashboard’s Visits, Resources and Follow-ups, and comments on a visit, follow this.'
  },
  {
    id: 'visits_edit', card: 'visits', label: 'Edit visits and resources', short: 'Edit', base: 'none',
    keys: { own: 'edit_own_visits', people: 'edit_people_visits', locations: 'edit_branch_visits', everyone: 'edit_all_visits' },
    note: 'Releasing someone else’s Multifamily lead follows this too.'
  },
  {
    id: 'visits_delete', card: 'visits', label: 'Delete visits and resources', short: 'Delete', base: 'none',
    keys: { own: 'delete_own_visits', people: 'delete_people_visits', locations: 'delete_branch_visits', everyone: 'delete_all_visits' }
  },
  {
    id: 'team_calendar', card: 'visits', label: 'Calendars', short: 'Calendars', base: 'own',
    keys: { people: 'view_people_calendar', locations: 'view_team_calendar' },
    note: 'Read only. Everyone sees their own.'
  },
  {
    id: 'sales_goals', card: 'visits', label: 'Sales goals and visit schedule', short: 'Goals', base: 'none',
    keys: { own: 'view_goals', people: 'view_people_goals', locations: 'view_team_goals' },
    impliedBy: { set_sales_goals: 'locations' },
    note: 'Set goals changes goals for the same people.'
  },
  {
    id: 'team_location', card: 'location_tracking', label: 'Team Location', short: 'Team Location', base: 'none',
    keys: { people: 'view_people_locations', locations: 'view_team_locations' }
  },
  {
    id: 'locate_now', card: 'location_tracking', label: 'Locate now', short: 'Locate now', base: 'none',
    keys: { people: 'locate_people_on_request', locations: 'locate_on_request' }
  },
  {
    id: 'send_notification', card: 'notifications', label: 'Send Notification', short: 'Send', base: 'none',
    keys: { people: 'send_people_notifications', locations: 'send_notifications' }
  }
] as AccessFeature[]);

const BY_ID = new Map(FEATURES.map((f) => [f.id, f]));

export const featureById = (id: string): AccessFeature | undefined => BY_ID.get(id);

const featureOrThrow = (id: string) => {
  const f = BY_ID.get(id);
  if (!f) throw new Error(`Unknown access feature "${id}": add it to FEATURES in src/utils/accessLevels.ts`);
  return f;
};

/** The levels a feature's picker offers, lowest first ('none' first when it can be switched off). */
export const levelsOffered = (feature: AccessFeature): HeldLevel[] => [
  ...(feature.base === 'none' ? ['none' as const] : []),
  ...LEVELS.filter((l) => (l === 'own' ? feature.base === 'own' || Boolean(feature.keys.own) : Boolean(feature.keys[l])))
];

const permsOf = (user: Loose | null | undefined): string[] => (Array.isArray(user?.permissions) ? user.permissions : []);

/** The level a role's permission list holds for one feature. */
export const levelFromPermissions = (permissions: readonly string[] | null | undefined, featureId: string): HeldLevel => {
  const feature = featureOrThrow(featureId);
  const held = new Set(permissions || []);
  let level: HeldLevel = feature.base;
  for (const l of LEVELS) {
    const key = feature.keys[l];
    if (key && held.has(key) && levelRank(l) > levelRank(level)) level = l;
  }
  // A switch that implies a level counts only when nothing the role holds reaches higher than own.
  if (feature.impliedBy && levelRank(level) <= levelRank('own')) {
    for (const [key, implied] of Object.entries(feature.impliedBy)) {
      if (held.has(key) && levelRank(implied) > levelRank(level)) level = implied;
    }
  }
  return level;
};

/** The level `user` ({ permissions }) holds for `featureId`. */
export const levelOf = (user: Loose | null | undefined, featureId: string): HeldLevel => levelFromPermissions(permsOf(user), featureId);

/** Every permission key that some level of the feature uses. */
export const featureKeys = (feature: AccessFeature): string[] => LEVELS.map((l) => feature.keys[l]).filter((k): k is string => Boolean(k));

/** The keys a role holds to be at `level` on `feature`: that level's key and every lower one's. */
export const keysFor = (feature: AccessFeature, level: HeldLevel): string[] =>
  LEVELS.filter((l) => levelRank(l) <= levelRank(level)).map((l) => feature.keys[l]).filter((k): k is string => Boolean(k));

/**
 * A role's permission list with `featureId` set to `level`: the feature's own keys are replaced, every other switch
 * is left exactly as it was. A level the feature doesn't offer is refused (it returns the list unchanged).
 */
export const withLevel = (permissions: readonly string[] | null | undefined, featureId: string, level: HeldLevel): string[] => {
  const feature = featureOrThrow(featureId);
  const current = [...(permissions || [])];
  if (!levelsOffered(feature).includes(level)) return current;
  const mine = new Set(featureKeys(feature));
  const kept = current.filter((k) => !mine.has(k));
  return [...kept, ...keysFor(feature, level)];
};

/** The features whose picker sits on a card. */
export const featuresOnCard = (cardId: string): AccessFeature[] => FEATURES.filter((f) => f.card === cardId);

/** Every key that a level picker sets (the card's own checkbox list leaves these out). */
export const LEVEL_KEYS: ReadonlySet<string> = new Set(FEATURES.flatMap(featureKeys));

/** The keys "My people" added (2026-12-23); no role holds one until an admin picks My people. */
export const PEOPLE_KEYS: readonly string[] = Object.freeze(FEATURES.map((f) => f.keys.people).filter((k): k is string => Boolean(k)));

/** Whether a role uses My people anywhere (the Users page asks those people for a Reports to). */
export const usesMyPeople = (permissions: readonly string[] | null | undefined) =>
  FEATURES.some((f) => levelFromPermissions(permissions, f.id) === 'people');
