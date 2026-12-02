import { describe, it, expect } from 'vitest';
import { normalLevel, planLevelUpdates, type LevelCustomer } from './customerLevelUpdate.ts';

const cust = (id: string, company: string, level: string): LevelCustomer => ({
  id,
  company,
  level,
  priceLevel: Number(level.slice(-1))
});

describe('normalLevel', () => {
  it('reads the usual spellings and nothing else', () => {
    expect(normalLevel('Level - 3')).toBe('Level - 3');
    expect(normalLevel(' level-1 ')).toBe('Level - 1');
    expect(normalLevel('Level 2')).toBe('Level - 2');
    expect(normalLevel('Level - 5')).toBeNull();
    expect(normalLevel('')).toBeNull();
    expect(normalLevel(undefined)).toBeNull();
  });
});

describe('planLevelUpdates', () => {
  const customers = [
    cust('1', 'Acme Stone', 'Level - 4'),
    cust('2', 'Beta Granite', 'Level - 3'),
    cust('3', 'Twin Co', 'Level - 4'),
    cust('4', 'twin co', 'Level - 4')
  ];

  it('changes the level and its price level together, matching case-insensitively', () => {
    const p = planLevelUpdates([{ company: ' ACME STONE ', level: 'Level - 1' }], customers);
    expect(p.changes).toEqual([{ id: '1', company: 'Acme Stone', from: 'Level - 4', to: 'Level - 1', fromPrice: 4, toPrice: 1 }]);
  });

  it('counts a customer already on that level as the same, not a change', () => {
    const p = planLevelUpdates([{ company: 'Beta Granite', level: 'Level - 3' }], customers);
    expect(p.changes).toEqual([]);
    expect(p.same).toBe(1);
  });

  it('lists, and leaves alone, a name nobody has, a name two customers have and a bad level', () => {
    const p = planLevelUpdates(
      [
        { company: 'Nobody Inc', level: 'Level - 2' },
        { company: 'Twin Co', level: 'Level - 2' },
        { company: 'Acme Stone', level: 'Gold' }
      ],
      customers
    );
    expect(p.changes).toEqual([]);
    expect(p.notFound).toEqual(['Nobody Inc']);
    expect(p.ambiguous).toEqual(['Twin Co']);
    expect(p.badLevel).toEqual([{ company: 'Acme Stone', level: 'Gold' }]);
  });

  it('refuses a name the sheet gives two different levels', () => {
    const p = planLevelUpdates(
      [
        { company: 'Acme Stone', level: 'Level - 1' },
        { company: 'acme stone', level: 'Level - 2' }
      ],
      customers
    );
    expect(p.changes).toEqual([]);
    expect(p.conflicting).toEqual(['Acme Stone']);
  });

  it('does not match a near-miss name', () => {
    const p = planLevelUpdates([{ company: 'Acme Stone LLC', level: 'Level - 1' }], customers);
    expect(p.changes).toEqual([]);
    expect(p.notFound).toEqual(['Acme Stone LLC']);
  });
});
