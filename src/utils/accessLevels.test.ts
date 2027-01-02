import { describe, expect, it } from 'vitest';
import {
  FEATURES, LEVELS, LEVEL_KEYS, PEOPLE_KEYS, atLeast, featureById, featureKeys, featuresOnCard, keysFor, levelFromPermissions,
  levelOf, levelRank, levelsOffered, usesMyPeople, withLevel
} from './accessLevels.ts';
import { PAGE_PERMISSIONS } from '../features/users/roles/pagePermissions.ts';

const f = (id: string) => featureById(id)!;

describe('the levels', () => {
  it('rank own < my people < my locations < everyone, with Off below them all', () => {
    expect(['none', ...LEVELS].map((l) => levelRank(l as never))).toEqual([0, 1, 2, 3, 4]);
    expect(atLeast('locations', 'people')).toBe(true);
    expect(atLeast('people', 'locations')).toBe(false);
    expect(atLeast('none', 'own')).toBe(false);
  });
});

describe('levelOf: today’s switches are the levels', () => {
  it('reads See visits from View branch / View all, and own with neither', () => {
    expect(levelFromPermissions([], 'visits_view')).toBe('own');
    expect(levelFromPermissions(['view_branch_visits'], 'visits_view')).toBe('locations');
    expect(levelFromPermissions(['view_all_visits'], 'visits_view')).toBe('everyone');
    expect(levelFromPermissions(['view_branch_visits', 'view_all_visits'], 'visits_view')).toBe('everyone'); // View all wins, as it did
    expect(levelFromPermissions(['view_people_visits'], 'visits_view')).toBe('people');
    expect(levelFromPermissions(['view_people_visits', 'view_branch_visits'], 'visits_view')).toBe('locations');
  });

  it('reads Edit as off with no switch, and own / my locations / everyone from the old ones', () => {
    expect(levelFromPermissions([], 'visits_edit')).toBe('none');
    expect(levelFromPermissions(['edit_own_visits'], 'visits_edit')).toBe('own');
    expect(levelFromPermissions(['edit_branch_visits'], 'visits_edit')).toBe('locations');
    expect(levelFromPermissions(['edit_own_visits', 'edit_all_visits'], 'visits_edit')).toBe('everyone');
    expect(levelFromPermissions(['delete_people_visits'], 'visits_delete')).toBe('people');
  });

  it('counts Set goals as My locations only when nothing reaches higher than own', () => {
    expect(levelFromPermissions(['set_sales_goals'], 'sales_goals')).toBe('locations');
    expect(levelFromPermissions(['view_goals', 'set_sales_goals'], 'sales_goals')).toBe('locations');
    expect(levelFromPermissions(['view_people_goals', 'set_sales_goals'], 'sales_goals')).toBe('people');
    expect(levelFromPermissions(['view_goals'], 'sales_goals')).toBe('own');
    expect(levelFromPermissions([], 'sales_goals')).toBe('none');
  });

  it('reads a user’s own permissions, and treats a missing list as none', () => {
    expect(levelOf({ permissions: ['view_team_calendar'] }, 'team_calendar')).toBe('locations');
    expect(levelOf(null, 'team_calendar')).toBe('own');
    expect(levelOf({ permissions: 'view_all_visits' }, 'visits_view')).toBe('own');
    expect(levelFromPermissions(null, 'team_location')).toBe('none');
  });

  it('refuses a feature nobody listed, so a typo can never quietly grant nothing or everything', () => {
    expect(() => levelOf({ permissions: [] }, 'visits_veiw')).toThrow(/Unknown access feature/);
    expect(featureById('nope')).toBeUndefined();
  });
});

describe('the picker', () => {
  it('offers only levels that have a switch, and Off only for actions', () => {
    expect(levelsOffered(f('visits_view'))).toEqual(['own', 'people', 'locations', 'everyone']);
    expect(levelsOffered(f('visits_edit'))).toEqual(['none', 'own', 'people', 'locations', 'everyone']);
    expect(levelsOffered(f('team_calendar'))).toEqual(['own', 'people', 'locations']);
    expect(levelsOffered(f('team_location'))).toEqual(['none', 'people', 'locations']);
  });

  it('stores a level as its key and every lower key, so older checks of a lower switch still hold', () => {
    expect(keysFor(f('visits_edit'), 'locations')).toEqual(['edit_own_visits', 'edit_people_visits', 'edit_branch_visits']);
    expect(keysFor(f('visits_edit'), 'none')).toEqual([]);
    expect(keysFor(f('visits_view'), 'own')).toEqual([]);
  });

  it('withLevel swaps the feature’s keys and leaves every other switch alone', () => {
    const before = ['add_visits', 'edit_own_visits', 'edit_all_visits', 'view_dashboard'];
    const after = withLevel(before, 'visits_edit', 'people');
    expect(after).toEqual(['add_visits', 'view_dashboard', 'edit_own_visits', 'edit_people_visits']);
    expect(levelFromPermissions(after, 'visits_edit')).toBe('people');
    expect(withLevel(after, 'visits_edit', 'none')).toEqual(['add_visits', 'view_dashboard']);
  });

  it('refuses a level a feature does not offer (the list comes back unchanged)', () => {
    const before = ['view_team_calendar'];
    expect(withLevel(before, 'team_calendar', 'everyone')).toEqual(before);
    expect(withLevel(null, 'team_location', 'own')).toEqual([]);
  });

  it('every level round-trips through withLevel and levelFromPermissions', () => {
    for (const feature of FEATURES) {
      for (const level of levelsOffered(feature)) {
        expect(levelFromPermissions(withLevel(['other_switch'], feature.id, level), feature.id)).toBe(level);
      }
    }
  });
});

describe('the list', () => {
  it('has unique ids and keys, no key in two features', () => {
    expect(new Set(FEATURES.map((x) => x.id)).size).toBe(FEATURES.length);
    const keys = FEATURES.flatMap(featureKeys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(LEVEL_KEYS.size).toBe(keys.length);
  });

  it('puts every feature on a card that exists, and every switch it reuses is already on that card', () => {
    const cards = new Map(PAGE_PERMISSIONS.map((c) => [c.id, new Set(c.actions.map((a) => a.key))]));
    for (const feature of FEATURES) {
      expect(cards.has(feature.card), feature.id).toBe(true);
      for (const key of featureKeys(feature)) {
        if (PEOPLE_KEYS.includes(key)) continue; // My people's keys are set by the level picker, not a checkbox
        expect(cards.get(feature.card)!.has(key), `${feature.id}: ${key}`).toBe(true);
      }
    }
    expect(featuresOnCard('visits').map((x) => x.id)).toContain('visits_view');
  });

  it('has a My people key for every feature, held by no role until an admin picks it', () => {
    expect(PEOPLE_KEYS).toHaveLength(FEATURES.length);
    expect(usesMyPeople(['view_branch_visits', 'edit_branch_visits'])).toBe(false);
    expect(usesMyPeople(['view_people_visits'])).toBe(true);
    expect(usesMyPeople(undefined)).toBe(false);
  });
});
