// @vitest-environment jsdom
// Users & Roles renders: the Users list with its Online column, locked and
// inactive badges and row menus; team access (no roles, Unlock/Deactivate
// only); Add / Edit user; Roles & Permissions with a page card's dialog;
// Locations with the no-address banner and the Location form; Side Nav Order.
// The API is a fake keyed on the URL.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const HOUR = 3600 * 1000;
const ADMIN = { _id: 'u1', id: 'u1', username: 'krish', role: 'admin', assignedLocations: ['*'], location: 'Seattle', permissions: ['manage_users'] };
const auth = { user: ADMIN as Record<string, unknown> };
const users = [
  { _id: 'u1', username: 'krish', displayName: 'Krish', email: 'k@es.com', role: 'admin', assignedLocations: ['*'], location: 'Seattle', isActive: true },
  { _id: 'u2', username: 'rita', displayName: 'Rita', email: 'rita@es.com', role: 'sales_rep', assignedLocations: ['Seattle'], location: 'Seattle', isActive: true },
  { _id: 'u3', username: 'old', displayName: 'Old Driver', role: 'driver', assignedLocations: ['Seattle'], isActive: false, deactivatedAt: '2026-09-01T12:00:00.000Z' },
  { _id: 'u4', username: 'lee', displayName: 'Lee', email: 'lee@es.com', role: 'sales_rep', assignedLocations: ['Seattle'], isActive: true, loginAttempts: 5, lockUntil: new Date(Date.now() + 2 * HOUR).toISOString() }
];
const roles = [
  { _id: 'r1', name: 'admin', displayName: 'Admin', isSystem: true, permissions: ['manage_users'] },
  { _id: 'r2', name: 'sales_rep', displayName: 'Sales Rep', isSystem: true, permissions: ['view_dashboard'] },
  { _id: 'r3', name: 'manager', displayName: 'Manager', isSystem: false, permissions: ['manage_team_users'], manageableRoles: ['sales_rep'] }
];
const locations = [
  { _id: 'l1', name: 'Seattle', fullName: 'Easy Stones - Seattle', shortCode: 'SEA', primaryContact: { name: 'Rita', address: { street: '1 Main St', city: 'Seattle', state: 'WA', zipCode: '98101' } } },
  { _id: 'l2', name: 'Spokane', rdc: 'Seattle' }
];
const calls: string[] = [];
const answer = (url: string) => {
  const u = String(url);
  calls.push(u);
  const body = u.includes('/api/admin/users/presence') ? [{ userId: 'u2', status: 'active', device: 'phone', tabs: 1 }]
    : u.includes('/api/admin/users') ? users
      : u.includes('/api/admin/roles') ? roles
        : [];
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string) => answer(u) }));
vi.mock('../../api/presence', () => ({ subscribePresence: () => () => {} }));
globalThis.fetch = ((u: string) => answer(u)) as typeof fetch;

const { default: UsersRolesTab } = await import('./UsersRolesTab');
const { default: NavOrderTab } = await import('./navOrder/NavOrderTab');

const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (section: string) => { render(<UsersRolesTab section={section} locations={locations} fetchLocations={() => {}} />); await settle(); };
// The Users list is the Customers list's table (cl-table); a row is found by the person's name.
const rowOf = (name: string) => [...document.querySelectorAll('.users-cl-table tbody tr')].find((tr) => tr.querySelector('.cl-colink')?.textContent === name) as Element;
const rowMenu = (name: string) => fireEvent.click(screen.getByLabelText(`Actions for ${name}`));
const menuLabels = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent?.trim());
const header = () => document.querySelector('.cl-hdr') as Element;
const addUserBtn = () => [...header().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add user');

beforeEach(() => { auth.user = ADMIN; calls.length = 0; });
afterEach(() => cleanup());

describe('Users & Roles', () => {
  it('lists people with who is online, locked and inactive', async () => {
    await open('users');
    expect(rowOf('Rita').textContent).toContain('Online');
    expect(rowOf('Old Driver').textContent).toContain('Deactivated');
    expect(rowOf('Lee').textContent).toContain('Locked');
    expect(screen.getAllByText('Sales Rep').length).toBeGreaterThan(0);
    // The ⋯ menu's "Show who's online" filters the list to the people online now.
    fireEvent.click(screen.getByLabelText('More actions'));
    fireEvent.click(screen.getByText(/Show who’s online/));
    expect(document.querySelectorAll('.users-cl-table tbody tr').length).toBe(1);
    expect(rowOf('Rita')).toBeTruthy();
  });
  it('filters by role from the filter panel, and Reset clears it', async () => {
    await open('users');
    fireEvent.click(screen.getByLabelText('Filters'));
    fireEvent.click([...document.querySelectorAll('.users-hm-field .cl-dd-btn')][0]);
    fireEvent.click(screen.getByRole('checkbox', { name: /Admin/ }));
    expect(document.querySelectorAll('.users-cl-table tbody tr').length).toBe(1);
    expect(screen.getByLabelText('Filters, 1 on')).toBeTruthy();
    fireEvent.click(screen.getByText('Reset'));
    expect(document.querySelectorAll('.users-cl-table tbody tr').length).toBe(4);
  });
  it("offers each row's actions, Unlock only when locked", async () => {
    await open('users');
    rowMenu('Lee');
    expect(menuLabels()).toEqual(['View details', 'Edit user', 'Unlock account', 'Deactivate', 'Delete…']);
    cleanup(); await open('users');
    rowMenu('Old Driver');
    expect(menuLabels()).toContain('Reactivate');
    expect(menuLabels()).not.toContain('Unlock account');
  });
  it('opens Edit user with the lock and Unlock now', async () => {
    await open('users');
    rowMenu('Lee');
    fireEvent.click(screen.getByRole('menuitem', { name: /Edit user/ }));
    expect(document.body.textContent).toContain('Edit user');
    expect(screen.getByText('Unlock now')).toBeTruthy();
  });
  it('opens a person from the list in the side panel', async () => {
    await open('users');
    fireEvent.click(rowOf('Rita').querySelector('.cl-colink') as Element);
    expect(document.querySelector('.cl-drawer')?.textContent).toContain('Rita');
  });
  it('opens Add user', async () => {
    await open('users');
    fireEvent.click(addUserBtn() as Element);
    expect(screen.getByText('Add a user')).toBeTruthy();
  });
  it('team access reads only its people and may unlock / deactivate', async () => {
    auth.user = { ...ADMIN, role: 'manager', permissions: ['manage_team_users'] };
    await open('users');
    expect(calls.some((u) => u.includes('/api/admin/roles'))).toBe(false);
    rowMenu('Lee');
    expect(menuLabels()).toEqual(['Unlock account', 'Deactivate']);
    expect(addUserBtn()).toBeUndefined();
  });
  it('edits a role: Sales Rep first, a card opens its switches, team roles show', async () => {
    await open('roles');
    expect(screen.getByText('Sales Rep Access Permissions')).toBeTruthy();
    fireEvent.click([...document.querySelectorAll('.page-perm-card')].find((c) => c.textContent?.includes('Users & Roles')) as Element);
    expect(screen.getAllByText('Turn all on').length).toBeGreaterThan(0);
    cleanup(); await open('roles');
    fireEvent.click(document.querySelectorAll('.role-list-item')[2]);
    expect(screen.getByText('People Manager can manage')).toBeTruthy();
    fireEvent.click([...header().querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add role') as Element);
    expect(screen.getByText('Create Custom Role')).toBeTruthy();
  });
  it('roles: the Show filter narrows the list, and ⋯ duplicates the open role', async () => {
    await open('roles');
    expect(document.querySelectorAll('.role-list-item').length).toBe(3);
    fireEvent.click(screen.getByLabelText('Show'));
    fireEvent.click(document.querySelector('.users-hm-field .cl-dd-btn') as Element);
    fireEvent.click(screen.getByRole('checkbox', { name: /Made here/ }));
    expect([...document.querySelectorAll('.role-list-item')].map((r) => r.querySelector('.role-display-name')?.textContent)).toEqual(['Manager']);
    fireEvent.click(screen.getByText('Reset'));
    fireEvent.click(screen.getByLabelText('More actions'));
    expect(screen.getByRole('menuitem', { name: /Duplicate Sales Rep/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Delete Sales Rep/ })).toBeNull();
  });
  it('lists locations, flags one with no address, opens the form', async () => {
    await open('locations');
    expect(screen.getByText('Spokane has no address yet.', { exact: false })).toBeTruthy();
    expect(screen.getByText('RDC: Easy Stones - Seattle')).toBeTruthy();
    fireEvent.click(document.querySelectorAll('.action-icon-btn')[0]);
    expect(document.body.textContent).toContain('Edit location');
  });
  it('shows "Access Restricted" when the list is refused', async () => {
    const real = globalThis.fetch;
    vi.spyOn(Response.prototype, 'ok', 'get').mockReturnValue(false);
    await open('users');
    expect(screen.getByText('Access Restricted')).toBeTruthy();
    vi.restoreAllMocks();
    globalThis.fetch = real;
  });
});

describe('Side Nav Order', () => {
  it('moves a section and saves the new order', async () => {
    const onSave = vi.fn(async () => {});
    render(<NavOrderTab order={null} onSave={onSave} />);
    expect(document.querySelector('.nvo-title')?.textContent).toBe('Side Nav Order');
    fireEvent.click(document.querySelectorAll('.nvo-arrow')[1]);
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    fireEvent.click(screen.getByText('Save order'));
    await settle();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Saved for everyone')).toBeTruthy();
  });
});
