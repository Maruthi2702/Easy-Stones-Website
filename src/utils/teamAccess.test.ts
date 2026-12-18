import { describe, it, expect } from 'vitest';
import {
  TEAM_PERMISSION, hasTeamUserAccess, canOpenUsersPage,
  locationsWithin, canManageMember, cleanManageableRoles, protectedRoleNames
} from './teamAccess.ts';

describe('page access', () => {
  const team = { permissions: [TEAM_PERMISSION] };
  const admin = { permissions: ['manage_users'] };
  it('their own Users action wins over team access', () => {
    expect(hasTeamUserAccess(admin)).toBe(false);
    expect(hasTeamUserAccess({ permissions: [TEAM_PERMISSION, 'unlock_users'] })).toBe(false);
    expect(hasTeamUserAccess({ permissions: ['manage_users', TEAM_PERMISSION] })).toBe(false);
    expect(hasTeamUserAccess(team)).toBe(true);
  });
  it('opens the Users page for either, not for nobody', () => {
    expect(canOpenUsersPage(team)).toBe(true);
    expect(canOpenUsersPage(admin)).toBe(true);
    expect(canOpenUsersPage({ permissions: ['view_customers'] })).toBe(false);
    expect(canOpenUsersPage(null)).toBe(false);
  });
});

describe('locationsWithin', () => {
  it('needs every one of their locations to be the manager\'s', () => {
    expect(locationsWithin(['Seattle', 'Kent'], ['Seattle'])).toBe(true);
    expect(locationsWithin(['Seattle'], ['Seattle', 'Spokane'])).toBe(false);
  });
  it('lets only an all-locations manager reach an all-locations or location-less person', () => {
    expect(locationsWithin(['*'], ['Spokane'])).toBe(true);
    expect(locationsWithin(['*'], ['*'])).toBe(true);
    expect(locationsWithin(['Seattle'], ['*'])).toBe(false);
    expect(locationsWithin(['Seattle'], [])).toBe(false);
    expect(locationsWithin(undefined, ['Seattle'])).toBe(false);
  });
});

describe('canManageMember', () => {
  const manager = { id: 'm1', assignedLocations: ['Seattle'] };
  const base = { manager, manageableRoles: ['sales_rep', 'driver'], protectedRoles: ['admin'] };
  const rep = { _id: 'u1', role: 'sales_rep', assignedLocations: ['Seattle'] };
  it('allows a listed role at the manager\'s location', () => {
    expect(canManageMember({ ...base, target: rep })).toBe(true);
    expect(canManageMember({ ...base, target: { ...rep, role: ' Driver ' } })).toBe(true);
  });
  it('refuses a role that is not listed, a role holding Full access, and yourself', () => {
    expect(canManageMember({ ...base, target: { ...rep, role: 'manager' } })).toBe(false);
    expect(canManageMember({ ...base, manageableRoles: ['admin'], target: { ...rep, role: 'admin' } })).toBe(false);
    // Any role with Full access is out of reach, whatever it is called:
    const owner = protectedRoleNames([{ name: 'Owner', permissions: ['manage_users'] }, { name: 'driver', permissions: [] }]);
    expect(canManageMember({ ...base, protectedRoles: owner, manageableRoles: ['owner', 'driver'], target: { ...rep, role: 'owner' } })).toBe(false);
    expect(canManageMember({ ...base, protectedRoles: owner, manageableRoles: ['owner', 'driver'], target: { ...rep, role: 'driver' } })).toBe(true);
    // ...and a role called admin that doesn't hold it is NOT protected by its name.
    expect(canManageMember({ ...base, protectedRoles: [], manageableRoles: ['admin'], target: { ...rep, role: 'admin' } })).toBe(true);
    expect(canManageMember({ ...base, target: { ...rep, _id: 'm1' } })).toBe(false);
  });
  it('refuses someone who also works outside the manager\'s locations', () => {
    expect(canManageMember({ ...base, target: { ...rep, assignedLocations: ['Seattle', 'Spokane'] } })).toBe(false);
  });
  it('refuses everyone when no roles are listed', () => {
    expect(canManageMember({ manager, manageableRoles: [], target: rep })).toBe(false);
    expect(canManageMember({ manager, manageableRoles: undefined, target: rep })).toBe(false);
  });
  it('refuses everyone when the protected roles were not worked out (fails closed)', () => {
    expect(canManageMember({ manager, manageableRoles: ['sales_rep'], target: rep })).toBe(false);
  });
});

describe('cleanManageableRoles', () => {
  it('lower-cases, de-duplicates, and drops Full-access roles and the role itself', () => {
    expect(cleanManageableRoles(['Driver', 'driver', 'admin', 'manager', ' sales_rep '], 'manager', ['admin'])).toEqual(['driver', 'sales_rep']);
    expect(cleanManageableRoles('nope', 'manager', ['admin'])).toEqual([]);
  });
});

describe('protectedRoleNames', () => {
  it('is the roles holding Full access (manage_users), by switch and not by name', () => {
    expect(protectedRoleNames([
      { name: 'Admin', permissions: ['manage_users'] },
      { name: 'director', permissions: ['manage_users', 'view_customers'] },
      { name: 'manager', permissions: ['manage_team_users'] },
      { name: 'driver' }
    ])).toEqual(['admin', 'director']);
    expect(protectedRoleNames(null)).toEqual([]);
  });
});
