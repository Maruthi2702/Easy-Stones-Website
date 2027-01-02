import { describe, expect, it } from 'vitest';
import {
  REPORTS_TO_MESSAGES, buildOrgTree, chainAbove, effectiveManagerOf, indexStaff, isAbove, isActivePerson, loopIds, managerIdOf,
  peopleBelow, personId, reportsToProblem, skipsBranch
} from './orgChart.ts';

const p = (id: string, reportsToId: string | null, locs: string[] = ['Kent'], extra: Record<string, unknown> = {}) =>
  ({ _id: id, displayName: id.toUpperCase(), reportsToId, assignedLocations: locs, location: locs[0] === '*' ? '' : locs[0], ...extra });

// ceo (*) ← dana (*) ← omar (Kent, Seattle) ← ben (Kent) ← ana, leo (Kent); cara (Seattle) ← omar; zoe (Puyallup) ← ceo
const STAFF = [
  p('ceo', null, ['*']), p('dana', 'ceo', ['*']), p('omar', 'dana', ['Kent', 'Seattle']),
  p('ben', 'omar'), p('ana', 'ben'), p('leo', 'ben'), p('cara', 'omar', ['Seattle']), p('zoe', 'ceo', ['Puyallup'])
];

describe('reading a person', () => {
  it('takes either id spelling, an empty or missing Reports to, and either active flag', () => {
    expect(personId({ id: 'a' })).toBe('a');
    expect(personId({ _id: 'b' })).toBe('b');
    expect(personId(null)).toBe('');
    expect(managerIdOf({ reportsToId: ' x ' })).toBe('x');
    expect(managerIdOf({ reportsToId: null })).toBe('');
    expect(managerIdOf({})).toBe('');
    expect(isActivePerson({ isActive: false })).toBe(false);
    expect(isActivePerson({ active: false })).toBe(false);
    expect(isActivePerson({})).toBe(true);
    expect(isActivePerson(null)).toBe(false);
  });

  it('indexes people, skipping rows with no id and Reports to that points at nobody or themselves', () => {
    const idx = indexStaff([{ displayName: 'no id' }, p('a', 'a'), p('b', 'ghost'), p('c', 'b')]);
    expect([...idx.byId.keys()]).toEqual(['a', 'b', 'c']);
    expect(idx.reportsOf.get('a')).toBeUndefined();
    expect(idx.reportsOf.get('b')).toEqual(['c']);
    expect(indexStaff().byId.size).toBe(0);
  });
});

describe('my people: everyone below', () => {
  it('goes however many levels down, never including the manager', () => {
    expect([...peopleBelow('omar', STAFF)].sort()).toEqual(['ana', 'ben', 'cara', 'leo']);
    expect([...peopleBelow('ceo', STAFF)].sort()).toEqual(['ana', 'ben', 'cara', 'dana', 'leo', 'omar', 'zoe']);
    expect(peopleBelow('ana', STAFF).size).toBe(0);
    expect(peopleBelow('', STAFF).size).toBe(0);
    expect(peopleBelow(undefined, STAFF).size).toBe(0);
  });

  it('walks through a deactivated manager, so their people move up to the next one', () => {
    const staff = STAFF.map((x) => (x._id === 'ben' ? { ...x, isActive: false } : x));
    expect(peopleBelow('omar', staff).has('ana')).toBe(true);
    expect(effectiveManagerOf('ana', staff)).toBe('omar');
    expect(effectiveManagerOf('omar', staff)).toBe('dana');
    expect(effectiveManagerOf('ceo', staff)).toBe('');
  });

  it('stops at a loop instead of running forever', () => {
    const staff = [p('a', 'b'), p('b', 'c'), p('c', 'a'), p('d', 'a')];
    expect([...peopleBelow('a', staff)].sort()).toEqual(['b', 'c', 'd']);
    expect(chainAbove('a', staff)).toEqual(['b', 'c']);
    expect([...loopIds(staff)].sort()).toEqual(['a', 'b', 'c']);
    expect(loopIds(STAFF).size).toBe(0);
  });

  it('reads the line of managers above someone, nearest first', () => {
    expect(chainAbove('ana', STAFF)).toEqual(['ben', 'omar', 'dana', 'ceo']);
    expect(chainAbove('ceo', STAFF)).toEqual([]);
    expect(chainAbove('nobody', STAFF)).toEqual([]);
    expect(isAbove('omar', 'ana', STAFF)).toBe(true);
    expect(isAbove('cara', 'ana', STAFF)).toBe(false);
    expect(isAbove('', 'ana', STAFF)).toBe(false);
  });

  it('accepts a prepared index as well as the staff list', () => {
    const idx = indexStaff(STAFF);
    expect(peopleBelow('ben', idx)).toEqual(peopleBelow('ben', STAFF));
    expect(chainAbove('leo', idx)).toEqual(['ben', 'omar', 'dana', 'ceo']);
  });
});

describe('Reports to checks', () => {
  it('allows clearing it, and a real, active manager outside their own line', () => {
    expect(reportsToProblem('ana', '', STAFF)).toBeNull();
    expect(reportsToProblem('ana', null, STAFF)).toBeNull();
    expect(reportsToProblem('ana', 'cara', STAFF)).toBeNull();
  });

  it('refuses themselves, someone unknown, someone deactivated and a loop', () => {
    expect(reportsToProblem('ana', 'ana', STAFF)).toBe('self');
    expect(reportsToProblem('ana', 'ghost', STAFF)).toBe('unknown');
    expect(reportsToProblem('ana', 'tom', [...STAFF, p('tom', null, ['Kent'], { isActive: false })])).toBe('inactive');
    expect(reportsToProblem('omar', 'ana', STAFF)).toBe('loop'); // ana is under omar
    expect(reportsToProblem('ben', 'leo', STAFF)).toBe('loop');
    expect(REPORTS_TO_MESSAGES.loop).toMatch(/loop/);
  });
});

describe('skipping a level', () => {
  it('is someone whose manager works at none of their locations, or on All locations', () => {
    expect(skipsBranch(STAFF.find((x) => x._id === 'zoe'), STAFF)).toBe(true); // Puyallup → the CEO
    expect(skipsBranch(STAFF.find((x) => x._id === 'ana'), STAFF)).toBe(false); // Kent → Kent
    expect(skipsBranch(STAFF.find((x) => x._id === 'cara'), STAFF)).toBe(false); // Seattle → Kent + Seattle
  });

  it('never applies to someone on All locations, someone with no or an unknown manager, or a deactivated manager', () => {
    expect(skipsBranch(STAFF.find((x) => x._id === 'dana'), STAFF)).toBe(false);
    expect(skipsBranch(p('x', null, ['Kent']), STAFF)).toBe(false);
    expect(skipsBranch(p('x', 'ghost', ['Kent']), STAFF)).toBe(false);
    const staff = [...STAFF, p('gone', null, ['Seattle'], { isActive: false }), p('y', 'gone', ['Kent'])];
    expect(skipsBranch(staff.at(-1), staff)).toBe(false);
    expect(skipsBranch(null, STAFF)).toBe(false);
  });

  it('counts the home location as a place they work', () => {
    const staff = [p('m', null, ['Seattle']), { _id: 'r', reportsToId: 'm', location: 'Seattle', assignedLocations: ['Kent'] }];
    expect(skipsBranch(staff[1], staff)).toBe(false);
  });
});

describe('the org chart tree', () => {
  it('starts at the people nobody is over, by name, with everyone under them and a count', () => {
    const tree = buildOrgTree(STAFF);
    expect(tree.map((n) => n.id)).toEqual(['ceo']);
    expect(tree[0].below).toBe(7);
    expect(tree[0].reports.map((n) => n.id)).toEqual(['dana', 'zoe']);
    const omar = tree[0].reports[0].reports[0];
    expect(omar.reports.map((n) => n.id)).toEqual(['ben', 'cara']);
  });

  it('leaves deactivated people out and hangs their people under the next manager up', () => {
    const tree = buildOrgTree(STAFF.map((x) => (x._id === 'ben' ? { ...x, isActive: false } : x)));
    const omar = tree[0].reports[0].reports[0];
    expect(omar.reports.map((n) => n.id)).toEqual(['ana', 'cara', 'leo']);
  });

  it('still shows everyone on a loop, cut once', () => {
    const tree = buildOrgTree([p('a', 'b'), p('b', 'a'), p('c', null)]);
    const ids: string[] = [];
    const walk = (n: { id: string; reports: never[] }) => { ids.push(n.id); n.reports.forEach(walk); };
    tree.forEach((n) => walk(n as never));
    expect(ids.sort()).toEqual(['a', 'b', 'c']);
  });

  it('builds nothing from nothing and names people with the given function', () => {
    expect(buildOrgTree()).toEqual([]);
    const tree = buildOrgTree([p('b', null), p('a', null)], (x) => String(x._id));
    expect(tree.map((n) => n.id)).toEqual(['a', 'b']);
  });
});
