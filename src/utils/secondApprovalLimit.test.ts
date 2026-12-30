import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SECOND_APPROVAL_CENTS, MAX_SECOND_APPROVAL_CENTS, cleanSecondApprovalCents, effectiveLimitCents, limitCentsOf, limitDollarsText,
  limitLabel, meetsLimit, needsFrozenLimit, parseLimitDollars, roleLimitPatch, secondApprovalLine
} from './secondApprovalLimit.ts';

describe('the stored limit', () => {
  it('starts at $150 and reads a missing or bad value as $150', () => {
    expect(DEFAULT_SECOND_APPROVAL_CENTS).toBe(15_000);
    expect(MAX_SECOND_APPROVAL_CENTS).toBe(10_000_000);
    for (const bad of [null, undefined, '', '  ', 'abc', -100, 150.5, 15_050, 10_000_100, Number.NaN, Infinity, {}, [], true]) {
      expect(limitCentsOf(bad)).toBe(15_000);
    }
  });
  it('keeps a good value, $0 and the top included, and reads a stored string', () => {
    expect(limitCentsOf(0)).toBe(0);
    expect(limitCentsOf(50_000)).toBe(50_000);
    expect(limitCentsOf(MAX_SECOND_APPROVAL_CENTS)).toBe(MAX_SECOND_APPROVAL_CENTS);
    expect(limitCentsOf('25000')).toBe(25_000);
  });
  it('a receipt keeps its saved limit; until one is saved it follows the cardholder’s role', () => {
    expect(effectiveLimitCents(50_000, 20_000)).toBe(50_000);
    expect(effectiveLimitCents(0, 20_000)).toBe(0);
    expect(effectiveLimitCents(null, 20_000)).toBe(20_000);
    expect(effectiveLimitCents(undefined, 20_000)).toBe(20_000);
    expect(effectiveLimitCents('', 20_000)).toBe(20_000);
    expect(effectiveLimitCents(null, null)).toBe(15_000);
    // A saved value that went bad reads as $150, never as the role's (the role may have changed since).
    expect(effectiveLimitCents(-5, 20_000)).toBe(15_000);
  });
});

describe('what the server takes for a role', () => {
  it('takes whole dollars from $0 to $100,000, in cents', () => {
    expect(cleanSecondApprovalCents(0)).toEqual({ cents: 0 });
    expect(cleanSecondApprovalCents(15_000)).toEqual({ cents: 15_000 });
    expect(cleanSecondApprovalCents(10_000_000)).toEqual({ cents: 10_000_000 });
  });
  it('refuses everything else, with the reason, and never rounds', () => {
    expect(cleanSecondApprovalCents(-100).problem).toMatch(/below \$0/);
    expect(cleanSecondApprovalCents(15_050).problem).toMatch(/whole dollars/);
    expect(cleanSecondApprovalCents(150.5).problem).toMatch(/whole dollars/);
    expect(cleanSecondApprovalCents(10_000_100).problem).toMatch(/\$100,000 or less/);
    for (const bad of ['15000', null, undefined, Number.NaN, Infinity, -Infinity, {}, [15_000], true]) {
      expect(cleanSecondApprovalCents(bad).problem).toBe('Enter the limit in dollars.');
    }
  });
});

describe('what the Roles screen takes', () => {
  it('reads dollars as typed', () => {
    expect(parseLimitDollars('150')).toEqual({ cents: 15_000 });
    expect(parseLimitDollars(' $1,500 ')).toEqual({ cents: 150_000 });
    expect(parseLimitDollars('0')).toEqual({ cents: 0 });
    expect(parseLimitDollars('250.00')).toEqual({ cents: 25_000 });
    expect(parseLimitDollars('100000')).toEqual({ cents: 10_000_000 });
    expect(parseLimitDollars(300)).toEqual({ cents: 30_000 });
  });
  it('refuses empty, cents, signs, text and too much', () => {
    expect(parseLimitDollars('').problem).toBe('Enter the limit in dollars.');
    expect(parseLimitDollars('   ').problem).toBe('Enter the limit in dollars.');
    expect(parseLimitDollars(null).problem).toBe('Enter the limit in dollars.');
    expect(parseLimitDollars('-50').problem).toMatch(/below \$0/);
    expect(parseLimitDollars('−50').problem).toMatch(/below \$0/);
    expect(parseLimitDollars('150.50').problem).toMatch(/whole dollars/);
    expect(parseLimitDollars('$1,500.25').problem).toMatch(/whole dollars/);
    expect(parseLimitDollars('abc').problem).toMatch(/like 150/);
    expect(parseLimitDollars('1,50').problem).toMatch(/like 150/);
    expect(parseLimitDollars('1e5').problem).toMatch(/like 150/);
    expect(parseLimitDollars('100001').problem).toMatch(/\$100,000 or less/);
    expect(parseLimitDollars('99999999999999999999').problem).toMatch(/\$100,000 or less/);
  });
});

describe('the words and the line', () => {
  it('writes the limit in whole dollars', () => {
    expect(limitLabel(15_000)).toBe('$150');
    expect(limitLabel(150_000)).toBe('$1,500');
    expect(limitLabel(0)).toBe('$0');
    expect(limitLabel(null)).toBe('$150');
    expect(limitDollarsText(50_000)).toBe('500');
    expect(limitDollarsText(undefined)).toBe('150');
  });
  it('a receipt needs it at or above the limit; $0 means every receipt', () => {
    expect(meetsLimit(14_999, 15_000)).toBe(false);
    expect(meetsLimit(15_000, 15_000)).toBe(true);
    expect(meetsLimit(49_999, 50_000)).toBe(false);
    expect(meetsLimit(50_000, 50_000)).toBe(true);
    expect(meetsLimit(1, 0)).toBe(true);
    expect(meetsLimit(0, 0)).toBe(true);
    expect(meetsLimit(null, 15_000)).toBe(false);
    expect(meetsLimit(15_000, null)).toBe(true);
  });
  it('says the line the screens show', () => {
    expect(secondApprovalLine(15_000)).toBe('Over $150 also needs a second approval');
    expect(secondApprovalLine(50_000)).toBe('Over $500 also needs a second approval');
    expect(secondApprovalLine(0)).toBe('Every receipt also needs a second approval');
  });
});

describe('when a receipt saves its limit', () => {
  it('only when it waits for approval and has none yet', () => {
    expect(needsFrozenLimit({ status: 'waiting' })).toBe(true);
    expect(needsFrozenLimit({ status: 'waiting', secondLimitCents: null })).toBe(true);
    expect(needsFrozenLimit({ status: 'waiting', secondLimitCents: '' })).toBe(true);
    expect(needsFrozenLimit({ status: 'waiting', secondLimitCents: 0 })).toBe(false);
    expect(needsFrozenLimit({ status: 'waiting', secondLimitCents: 50_000 })).toBe(false);
    for (const status of ['draft', 'missing', 'sent_back', 'approved', undefined]) expect(needsFrozenLimit({ status })).toBe(false);
  });
});

describe('a role save (POST and PUT /api/admin/roles)', () => {
  it('leaves the limit alone when the body doesn’t send one', () => {
    expect(roleLimitPatch({ permissions: [] })).toEqual({ set: {} });
    expect(roleLimitPatch({})).toEqual({ set: {} });
    expect(roleLimitPatch(undefined)).toEqual({ set: {} });
    expect(roleLimitPatch(null)).toEqual({ set: {} });
    expect(roleLimitPatch('secondApprovalCents')).toEqual({ set: {} });
  });
  it('saves a good limit, $0 included', () => {
    expect(roleLimitPatch({ secondApprovalCents: 50_000 })).toEqual({ set: { secondApprovalCents: 50_000 } });
    expect(roleLimitPatch({ secondApprovalCents: 0 })).toEqual({ set: { secondApprovalCents: 0 } });
    expect(roleLimitPatch({ secondApprovalCents: MAX_SECOND_APPROVAL_CENTS })).toEqual({ set: { secondApprovalCents: MAX_SECOND_APPROVAL_CENTS } });
  });
  it('refuses a bad one with the reason, naming the field, and never rounds', () => {
    const refused = (v: unknown) => roleLimitPatch({ secondApprovalCents: v }).refusal;
    expect(refused(15_050)).toEqual({ message: 'Use whole dollars, like 150.', problems: { secondApprovalCents: 'Use whole dollars, like 150.' } });
    expect(refused(-100)?.message).toBe('The limit can’t be below $0.');
    expect(refused(MAX_SECOND_APPROVAL_CENTS + 100)?.message).toBe('Use $100,000 or less.');
    expect(refused('15000')?.message).toBe('Enter the limit in dollars.');
    expect(refused(null)?.message).toBe('Enter the limit in dollars.');
    expect(refused(Number.NaN)?.message).toBe('Enter the limit in dollars.');
    expect(refused(1.5)?.message).toBe('Use whole dollars, like 150.');
    expect(roleLimitPatch({ secondApprovalCents: 15_050 }).set).toBeUndefined();
  });
});
