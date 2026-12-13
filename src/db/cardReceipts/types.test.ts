import { describe, expect, it } from 'vitest';
import { EXPENSE_LIST_CAP, RepeatExpenseError, StaleExpenseError } from './types.ts';

describe('the expense errors and the list cap', () => {
  it('a repeat carries the receipt that was saved first', () => {
    const e = new RepeatExpenseError({ id: 'x' });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('RepeatExpenseError');
    expect(e.existing).toEqual({ id: 'x' });
    expect(e.message).toMatch(/already uploaded/);
  });
  it('a stale write says to open the receipt again', () => {
    const e = new StaleExpenseError();
    expect(e.name).toBe('StaleExpenseError');
    expect(e.message).toMatch(/Open it again/);
  });
  it('a list is capped at 20,000', () => { expect(EXPENSE_LIST_CAP).toBe(20000); });
});
