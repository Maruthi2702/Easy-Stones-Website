// What Credit Card Receipts' own routes ask of the bank-statement check: every hook does nothing while the area is on MongoDB, and
// the ones that must never fail a save swallow a failure — while the one a void / date / amount change relies on rethrows it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const area = vi.hoisted(() => ({ value: 'postgres' }));
vi.mock('../appDb.ts', () => ({ areaOn: () => area.value }));

class FakeNearMatchError extends Error {}
const idx = vi.hoisted(() => ({
  claimUpload: vi.fn(), linkedExpenseIds: vi.fn(), statementMonthOfExpenses: vi.fn(), linkedLine: vi.fn(), linkedIssuer: vi.fn(), recheck: vi.fn(),
  amexNamesByDigits: vi.fn(), nearReceiptsFor: vi.fn(), matchReceiptToCharge: vi.fn()
}));
vi.mock('./index.ts', () => ({ ...idx, NearMatchError: FakeNearMatchError }));

const hooks = await import('./hooks.ts');
const by = { id: 'u1', name: 'Accounting' };

beforeEach(() => { area.value = 'postgres'; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('afterReceiptSaved', () => {
  it('hands the saved receipt to the check, as text and a number, and returns the voided row', async () => {
    idx.claimUpload.mockResolvedValue('voided-1');
    const r = await hooks.afterReceiptSaved({ _id: 'e1', cardId: 'c1', date: '2026-11-03', cents: '1234', merchant: 'SHELL' }, by);
    expect(r).toBe('voided-1');
    expect(idx.claimUpload).toHaveBeenCalledWith({ id: 'e1', cardId: 'c1', date: '2026-11-03', cents: 1234, merchant: 'SHELL' }, by);
  });
  it('reads the id from `id` when there is no `_id`, and blanks what is missing', async () => {
    idx.claimUpload.mockResolvedValue(undefined);
    expect(await hooks.afterReceiptSaved({ id: 'e2', cents: 5 }, by)).toBeNull();
    expect(idx.claimUpload).toHaveBeenCalledWith({ id: 'e2', cardId: '', date: '', cents: 5, merchant: '' }, by);
  });
  it('never fails the save', async () => {
    idx.claimUpload.mockRejectedValue(new Error('db down'));
    expect(await hooks.afterReceiptSaved({ _id: 'e1' }, by)).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });
  it('does nothing on MongoDB', async () => {
    area.value = 'mongo';
    expect(await hooks.afterReceiptSaved({ _id: 'e1' }, by)).toBeNull();
    expect(idx.claimUpload).not.toHaveBeenCalled();
  });
});

describe('afterCardSaved', () => {
  it('runs the check for that card’s bank', async () => {
    await hooks.afterCardSaved(by, 'encore');
    expect(idx.recheck).toHaveBeenCalledWith(by, { issuer: 'encore' });
  });
  it('runs it for every bank when none is named', async () => {
    await hooks.afterCardSaved(by);
    expect(idx.recheck).toHaveBeenCalledWith(by, { issuer: undefined });
  });
  it('a card of another kind has no statements to check', async () => {
    await hooks.afterCardSaved(by, 'other');
    expect(idx.recheck).not.toHaveBeenCalled();
  });
  it('never fails the save, and does nothing on MongoDB', async () => {
    idx.recheck.mockRejectedValue(new Error('x'));
    await expect(hooks.afterCardSaved(by, 'amex')).resolves.toBeUndefined();
    area.value = 'mongo';
    idx.recheck.mockClear();
    await hooks.afterCardSaved(by, 'amex');
    expect(idx.recheck).not.toHaveBeenCalled();
  });
});

describe('amexNameLookup', () => {
  const names = () => {
    idx.amexNamesByDigits.mockImplementation(async (_x: unknown, issuer: string) =>
      new Map(issuer === 'amex' ? [['92001', 'ABHINAV C MEDURI'], ['11111', 'OTHER']] : [['9902', 'ABHINAV M']]));
  };
  it('finds a card’s name by its digits, on its own bank, and by a 4-digit tail of a 5-digit card', async () => {
    names();
    const find = await hooks.amexNameLookup();
    expect(find('92001')).toBe('ABHINAV C MEDURI');
    expect(find('9902', 'encore')).toBe('ABHINAV M');
    expect(find('2001')).toBe('ABHINAV C MEDURI');
    expect(find('9902')).toBe('');
    expect(find('201')).toBe('');
    expect(find('00000')).toBe('');
  });
  it('is blank when the lookup fails, and on MongoDB', async () => {
    idx.amexNamesByDigits.mockRejectedValue(new Error('x'));
    expect((await hooks.amexNameLookup())('92001')).toBe('');
    area.value = 'mongo';
    expect((await hooks.amexNameLookup())('92001')).toBe('');
  });
});

describe('statementBankOf', () => {
  it('names the bank of the charge an expense answers, and says Amex when it cannot tell', async () => {
    idx.linkedIssuer.mockResolvedValue('encore');
    expect(await hooks.statementBankOf('e1')).toBe('Encore');
    idx.linkedIssuer.mockResolvedValue('amex');
    expect(await hooks.statementBankOf('e1')).toBe('Amex');
    idx.linkedIssuer.mockResolvedValue(null);
    expect(await hooks.statementBankOf('e1')).toBe('Amex');
    idx.linkedIssuer.mockRejectedValue(new Error('db down'));
    expect(await hooks.statementBankOf('e1')).toBe('Amex');
    area.value = 'mongo';
    expect(await hooks.statementBankOf('e1')).toBe('Amex');
  });
});

describe('amexChargeOf', () => {
  it('answers the charge an expense answers', async () => {
    idx.linkedLine.mockResolvedValue({ reference: 'R1' });
    expect(await hooks.amexChargeOf('e1')).toEqual({ reference: 'R1' });
  });
  it('is null on MongoDB', async () => {
    area.value = 'mongo';
    expect(await hooks.amexChargeOf('e1')).toBeNull();
  });
  it('throws when the link cannot be read, so a change is not let through on a guess', async () => {
    idx.linkedLine.mockRejectedValue(new Error('db down'));
    await expect(hooks.amexChargeOf('e1')).rejects.toThrow('db down');
  });
});

describe('statementMatches and statementMonthsOf', () => {
  it('answer what the check knows', async () => {
    idx.linkedExpenseIds.mockResolvedValue(new Set(['e1']));
    idx.statementMonthOfExpenses.mockResolvedValue(new Map([['e1', '2026-11']]));
    expect(await hooks.statementMatches(['e1', 'e2'])).toEqual(new Set(['e1']));
    expect(await hooks.statementMonthsOf(['e1'])).toEqual(new Map([['e1', '2026-11']]));
  });
  it('say "not known" (null), never "not matched", on MongoDB or a failed lookup', async () => {
    idx.linkedExpenseIds.mockRejectedValue(new Error('x'));
    idx.statementMonthOfExpenses.mockRejectedValue(new Error('x'));
    expect(await hooks.statementMatches(['e1'])).toBeNull();
    expect(await hooks.statementMonthsOf(['e1'])).toBeNull();
    area.value = 'mongo';
    expect(await hooks.statementMatches(['e1'])).toBeNull();
    expect(await hooks.statementMonthsOf(['e1'])).toBeNull();
  });
});

describe('near receipts and matching by hand', () => {
  it('lists the near receipts, and is null on MongoDB', async () => {
    idx.nearReceiptsFor.mockResolvedValue({ receipts: [] });
    expect(await hooks.nearReceiptsOf('p1')).toEqual({ receipts: [] });
    area.value = 'mongo';
    expect(await hooks.nearReceiptsOf('p1')).toBeNull();
  });
  it('matches by hand through the check', async () => {
    idx.matchReceiptToCharge.mockResolvedValue({ ok: true });
    expect(await hooks.matchByHand('p1', 'r1', 'u1', by)).toEqual({ ok: true });
    expect(idx.matchReceiptToCharge).toHaveBeenCalledWith('p1', 'r1', 'u1', by);
  });
  it('refuses with the reason on MongoDB', async () => {
    area.value = 'mongo';
    await expect(hooks.matchByHand('p1', 'r1', 'u1', by)).rejects.toBeInstanceOf(FakeNearMatchError);
  });
  it('re-exports the refusal error', () => { expect(hooks.NearMatchError).toBe(FakeNearMatchError); });
});
