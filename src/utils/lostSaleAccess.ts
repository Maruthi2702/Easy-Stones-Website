/**
 * Who may see, record, change and delete lost sales (Users & Roles → Lost
 * Sales). The server's /api/lost-sales routes, the side nav and the Lost Sales
 * screen all call these, so a button the screen offers is one the API accepts.
 * (The routes used to answer any login — a customer's or a kiosk's included.)
 *
 * Switches only (2026-12-18): a role's name decides nothing. Until then the
 * admin role saw the page without View and admin / director edited and
 * deleted without the switches; startupSeeds.ts handed those roles the three
 * switches once, so nobody lost anything. manage_lost_sales is an older key
 * some roles may still hold; it allows everything.
 */
import type { PermissionUser } from '../types/permissions.ts';

const permsOf = (user: PermissionUser): readonly string[] => (Array.isArray(user?.permissions) ? user.permissions : []);
const has = (user: PermissionUser, key: string) => permsOf(user).includes(key);

export const canViewLostSales = (user: PermissionUser) =>
  has(user, 'view_lost_sales') || has(user, 'manage_lost_sales');

export const canEditLostSales = (user: PermissionUser) =>
  has(user, 'edit_lost_sales') || has(user, 'manage_lost_sales');

export const canDeleteLostSales = (user: PermissionUser) =>
  has(user, 'delete_lost_sales') || has(user, 'manage_lost_sales');
