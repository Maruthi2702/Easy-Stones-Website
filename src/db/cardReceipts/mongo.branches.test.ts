/** The MongoDB copy of the receipts data layer, against stand-in models: what each call asks for, and the answers when a record is gone. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => {
  const chain = (result: unknown) => {
    const q: any = { sort: vi.fn(() => q), limit: vi.fn(() => q), lean: vi.fn(() => Promise.resolve(result)) };
    return q;
  };
  return {
    chain,
    ReceiptCategory: { findById: vi.fn() },
    CompanyCard: { findById: vi.fn() },
    CardExpense: { find: vi.fn(), findById: vi.fn(), create: vi.fn(), db: { collection: vi.fn(() => ({ insertOne: vi.fn() })) } }
  };
});
vi.mock('../../models/CardReceipts.ts', () => ({ ReceiptCategory: m.ReceiptCategory, CompanyCard: m.CompanyCard, CardExpense: m.CardExpense }));

import * as mongo from './mongo.ts';
import { StaleExpenseError } from './types.ts';

beforeEach(() => { vi.clearAllMocks(); });

describe('records that are gone', () => {
  it('a category, a card, an expense to change or delete answer null', async () => {
    m.ReceiptCategory.findById.mockResolvedValue(null);
    m.CompanyCard.findById.mockResolvedValue(null);
    m.CardExpense.findById.mockResolvedValue(null);
    expect(await mongo.changeCategory('x', {})).toBeNull();
    expect(await mongo.changeCard('x', {})).toBeNull();
    expect(await mongo.changeExpense('x', {}, { at: new Date(), by: 'a', action: 'edited', changes: '' } as never)).toBeNull();
    expect(await mongo.deleteExpense('x', 'by', 'why')).toBeNull();
  });
});

describe('listing expenses', () => {
  const asked = async (filter: any) => { m.CardExpense.find.mockReturnValue(m.chain([])); await mongo.listExpenses(filter); return m.CardExpense.find.mock.calls.at(-1)![0]; };
  it('asks for what each kind of list means', async () => {
    expect(await asked({ kind: 'waiting' })).toEqual({ status: 'waiting', voidedAt: null });
    expect(await asked({ kind: 'todo', userId: 'u' })).toMatchObject({ userId: 'u', voidedAt: null });
    expect(await asked({ kind: 'month', month: '2026-11', userId: 'u' })).toEqual({ month: '2026-11', userId: 'u' });
    expect(await asked({ kind: 'month', month: '2026-11', userIds: ['a', 'b'] })).toEqual({ month: '2026-11', userId: { $in: ['a', 'b'] } });
    expect(await asked({ kind: 'range', from: '2026-01-01', to: '2026-02-01' })).toEqual({ date: { $gte: '2026-01-01', $lte: '2026-02-01' } });
    expect(await asked({ kind: 'all' })).toEqual({});
  });
  it('refuses a statement list, which MongoDB cannot answer', async () => {
    await expect(mongo.listExpenses({ kind: 'statement' } as never)).rejects.toThrow(/Postgres/);
    await expect(mongo.listExpenses({ kind: 'waiting', statement: { month: '2026-11', bank: 'amex' } } as never)).rejects.toThrow(/Postgres/);
  });
});

describe('the same file twice', () => {
  it('no fingerprint finds nothing without asking', async () => {
    expect(await mongo.expensesWithReceiptHash('')).toEqual([]);
    expect(m.CardExpense.find).not.toHaveBeenCalled();
    m.CardExpense.find.mockReturnValue(m.chain([{ _id: 'a' }]));
    expect(await mongo.expensesWithReceiptHash('h')).toEqual([{ _id: 'a' }]);
  });
});

describe('adding and changing', () => {
  it('a taken id answers null; any other failure is passed on', async () => {
    m.CardExpense.create.mockRejectedValueOnce({ code: 11000 });
    expect(await mongo.addExpense('x', { repeatCheck: true } as never)).toBeNull();
    m.CardExpense.create.mockRejectedValueOnce(new Error('disk'));
    await expect(mongo.addExpense('x', {})).rejects.toThrow('disk');
    m.CardExpense.create.mockResolvedValueOnce({ toObject: () => ({ _id: 'x' }) });
    expect(await mongo.addExpense('x', {})).toEqual({ _id: 'x' });
  });
  it('a change on an older copy than the one the screen saw is refused, and one without a version goes through', async () => {
    const doc = () => ({ updatedAt: new Date('2026-11-05T10:00:00Z'), set: vi.fn(), history: { push: vi.fn() }, save: vi.fn(), toObject: () => ({ _id: 'x' }) });
    m.CardExpense.findById.mockResolvedValueOnce(doc());
    await expect(mongo.changeExpense('x', {}, { expectedUpdatedAt: new Date('2026-11-05T09:00:00Z') } as never)).rejects.toBeInstanceOf(StaleExpenseError);
    m.CardExpense.findById.mockResolvedValueOnce(doc());
    expect(await mongo.changeExpense('x', {}, { expectedUpdatedAt: new Date('2026-11-05T10:00:00Z'), keepsMatch: true } as never)).toEqual({ _id: 'x' });
    m.CardExpense.findById.mockResolvedValueOnce(doc());
    expect(await mongo.changeExpense('x', {}, { by: 'a' } as never)).toEqual({ _id: 'x' });
  });
});
