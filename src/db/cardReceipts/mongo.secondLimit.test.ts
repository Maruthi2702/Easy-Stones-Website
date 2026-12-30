/**
 * The MongoDB copy saves the cardholder's role's second-approval limit on a receipt the first time it waits, as the
 * Postgres path does (src/utils/secondApprovalLimit.ts). No database: the User and Role models are stand-ins found by
 * name, as mongo.ts looks them up, and the expense model's create is watched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { CardExpense } from '../../models/CardReceipts.ts';
import * as mongo from './mongo.ts';

const REP = '0000000000000000000000a1', GONE = '0000000000000000000000a2', NOROLE = '0000000000000000000000a3';
const people: Record<string, { role?: string }> = { [REP]: { role: 'sales_rep_travel' }, [NOROLE]: {} };
const roleLimits: Record<string, number | undefined> = { sales_rep_travel: 50_000 };
const chain = (value: unknown) => ({ select: () => ({ lean: () => Promise.resolve(value) }) });
const fakeUser = { findById: (id: string) => chain(people[id] ?? null) };
const fakeRole = { findOne: ({ name }: { name: string }) => chain(name in roleLimits ? { secondApprovalCents: roleLimits[name] } : null) };
const models = mongoose.models as Record<string, unknown>;
const saved = { User: models.User, Role: models.Role };
const doc = (over: Record<string, unknown> = {}) => ({ userId: REP, cents: 30_000, status: 'waiting', merchant: 'Shell', ...over });

beforeEach(() => {
  models.User = fakeUser;
  models.Role = fakeRole;
  vi.spyOn(CardExpense, 'create').mockImplementation(((d: Record<string, unknown>) => Promise.resolve({ toObject: () => d })) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  if (saved.User) models.User = saved.User; else delete models.User;
  if (saved.Role) models.Role = saved.Role; else delete models.Role;
});

describe('MongoDB: the limit saved on a receipt', () => {
  it('a receipt sent for approval saves its cardholder’s role’s limit', async () => {
    expect((await mongo.addExpense('e1', doc()))!.secondLimitCents).toBe(50_000);
  });

  it('a draft saves none, and a limit already on the receipt is kept', async () => {
    expect((await mongo.addExpense('e2', doc({ status: 'draft' })))!).not.toHaveProperty('secondLimitCents');
    expect((await mongo.addExpense('e3', doc({ secondLimitCents: 0 })))!.secondLimitCents).toBe(0);
  });

  it('a cardholder who is gone, has no role, a role with no limit, or no cardholder at all saves $150', async () => {
    expect((await mongo.addExpense('e4', doc({ userId: GONE })))!.secondLimitCents).toBe(15_000);
    expect((await mongo.addExpense('e5', doc({ userId: NOROLE })))!.secondLimitCents).toBe(15_000);
    people[NOROLE] = { role: 'office' };
    expect((await mongo.addExpense('e6', doc({ userId: NOROLE })))!.secondLimitCents).toBe(15_000);
    delete people[NOROLE].role;
    expect((await mongo.addExpense('e7', doc({ userId: '' })))!.secondLimitCents).toBe(15_000);
    expect((await mongo.addExpense('e8', doc({ userId: 'not-an-id' })))!.secondLimitCents).toBe(15_000);
  });

  it('without the User and Role models loaded it saves $150 rather than failing', async () => {
    delete models.User;
    expect((await mongo.addExpense('e9', doc()))!.secondLimitCents).toBe(15_000);
  });
});
