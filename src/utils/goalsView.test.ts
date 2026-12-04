import { describe, it, expect } from 'vitest';
import { groupByBranch, paceChip, shapeKind } from './goalsView.ts';

const p = (id: string, name: string, branch: string, you = false) => ({ id, name, branch, you });

describe('groupByBranch', () => {
  it('puts the viewer’s branch first, the rest A–Z, and a person with no branch last', () => {
    const groups = groupByBranch([p('1', 'Cristina', 'Atlanta'), p('2', 'Zed', ''), p('3', 'Krish', 'Seattle', true), p('4', 'Ben', 'Kent')]);
    expect(groups.map((g) => g.branch)).toEqual(['Seattle', 'Atlanta', 'Kent', 'Other']);
    expect(groups[0].label).toBe('Seattle · your branch');
    expect(groups[0].yours).toBe(true);
    expect(groups[1].label).toBe('Atlanta');
  });
  it('puts the viewer first inside their branch, then names A–Z', () => {
    const groups = groupByBranch([p('1', 'Maria', 'Seattle'), p('2', 'Adam', 'Seattle'), p('3', 'Krish', 'Seattle', true)]);
    expect(groups[0].people.map((x) => x.name)).toEqual(['Krish', 'Adam', 'Maria']);
  });
  it('with no one marked "you" (a manager’s view of other branches) there is no your-branch heading', () => {
    const groups = groupByBranch([p('1', 'B', 'Kent'), p('2', 'A', 'Atlanta')]);
    expect(groups.map((g) => [g.label, g.yours])).toEqual([['Atlanta', false], ['Kent', false]]);
  });
});

describe('paceChip', () => {
  it('says how many points ahead of or behind the pace mark', () => {
    expect(paceChip('behind', 88, 0.923)).toEqual({ tone: 'dn', icon: 'down', text: '4 pts behind pace' });
    expect(paceChip('onpace', 95, 0.923)).toEqual({ tone: 'up', icon: 'check', text: '3 pts ahead of pace' });
    expect(paceChip('onpace', 92, 0.923)).toEqual({ tone: 'up', icon: 'check', text: 'On pace' });
    expect(paceChip('behind', 0, 0.097)).toEqual({ tone: 'dn', icon: 'down', text: '10 pts behind pace' });
  });
  it('reads a single point as "1 pt" and never says 0 behind', () => {
    expect(paceChip('behind', 91, 0.923).text).toBe('1 pt behind pace');
    expect(paceChip('behind', 92, 0.923).text).toBe('1 pt behind pace');
  });
  it('keeps the plain words for the other states', () => {
    expect(paceChip('met', 101, 1).text).toBe('Goal met');
    expect(paceChip('under', 80, 1).text).toBe('Under goal');
    expect(paceChip('none', null, 0.5).text).toBe('No goal');
    expect(paceChip('upcoming', null, 0).text).toBe('Upcoming');
  });
});

describe('shapeKind', () => {
  it('names none, even (to the cent) and custom years', () => {
    expect(shapeKind(Array(12).fill(null))).toBe('none');
    expect(shapeKind([...Array(11).fill(8333), 8337].map((v, i) => (i === 11 ? 8334 : v)))).toBe('even');
    expect(shapeKind(Array(12).fill(100000))).toBe('even');
    expect(shapeKind([...Array(11).fill(100000), null])).toBe('custom');
    expect(shapeKind([...Array(11).fill(100000), 150000])).toBe('custom');
  });
});
