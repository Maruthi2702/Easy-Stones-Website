import type { Loose } from '../types/records.ts';
import { describe, it, expect } from 'vitest';
import { canViewLostSales, canEditLostSales, canDeleteLostSales } from './lostSaleAccess.ts';

const as = (role: string, ...permissions: string[]): Loose => ({ role, permissions });

describe('Lost Sales access — the screen\'s rules, now the API\'s too', () => {
  it('View, Edit and Delete each open by their own switch', () => {
    expect(canViewLostSales(as('csr', 'view_lost_sales'))).toBe(true);
    expect(canEditLostSales(as('csr', 'edit_lost_sales'))).toBe(true);
    expect(canDeleteLostSales(as('csr', 'delete_lost_sales'))).toBe(true);
    expect(canEditLostSales(as('csr', 'view_lost_sales'))).toBe(false);
    expect(canDeleteLostSales(as('sales_rep', 'view_lost_sales', 'edit_lost_sales'))).toBe(false);
  });

  it('the older manage_lost_sales allows everything', () => {
    const old = as('custom', 'manage_lost_sales');
    expect([canViewLostSales(old), canEditLostSales(old), canDeleteLostSales(old)]).toEqual([true, true, true]);
  });

  it('a role\'s name decides nothing: admin and director need the switches like anyone else', () => {
    for (const role of ['admin', 'director']) {
      expect([canViewLostSales(as(role)), canEditLostSales(as(role)), canDeleteLostSales(as(role))]).toEqual([false, false, false]);
    }
    const seeded = as('admin', 'view_lost_sales', 'edit_lost_sales', 'delete_lost_sales');
    expect([canViewLostSales(seeded), canEditLostSales(seeded), canDeleteLostSales(seeded)]).toEqual([true, true, true]);
  });

  it('gives a kiosk, a website customer or nobody nothing', () => {
    for (const user of [as('kiosk', 'create_checkins'), { role: 'customer', type: 'customer', permissions: [] }, null]) {
      expect([canViewLostSales(user), canEditLostSales(user), canDeleteLostSales(user)]).toEqual([false, false, false]);
    }
  });
});
