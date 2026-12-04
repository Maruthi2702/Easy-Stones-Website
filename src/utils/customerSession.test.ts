import { describe, it, expect } from 'vitest';
import { passwordStamp, customerSessionProblem } from './customerSession.ts';

describe('passwordStamp', () => {
  it('is steady for one hash, different for another, and not the hash', () => {
    const hash = '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';
    expect(passwordStamp(hash)).toBe(passwordStamp(hash));
    expect(passwordStamp(hash)).not.toBe(passwordStamp(hash + 'x'));
    expect(passwordStamp(hash)).toHaveLength(16);
    expect(hash).not.toContain(passwordStamp(hash));
  });

  it('is empty when there is no password', () => {
    expect(passwordStamp(null)).toBe('');
    expect(passwordStamp(undefined)).toBe('');
    expect(passwordStamp('')).toBe('');
  });
});

describe('customerSessionProblem', () => {
  const state = { isActive: true, stamp: passwordStamp('hash-1') };

  it('accepts a token issued against the current password', () => {
    expect(customerSessionProblem({ pv: state.stamp }, state)).toBeNull();
  });

  it('ends the session when the password changed since it was issued', () => {
    expect(customerSessionProblem({ pv: passwordStamp('hash-0') }, state)).toMatch(/password was changed/);
  });

  it('ends it for a deactivated account, even with the right password', () => {
    expect(customerSessionProblem({ pv: state.stamp }, { ...state, isActive: false })).toMatch(/deactivated/);
  });

  it('ends it when the customer is gone', () => {
    expect(customerSessionProblem({ pv: state.stamp }, null)).toMatch(/no longer exists/);
  });

  it('treats a missing isActive as active (accounts older than the switch)', () => {
    expect(customerSessionProblem({ pv: state.stamp }, { stamp: state.stamp })).toBeNull();
    expect(customerSessionProblem({ pv: state.stamp }, { isActive: null, stamp: state.stamp })).toBeNull();
  });

  it('accepts an older token that has no fingerprint, but still checks the account', () => {
    expect(customerSessionProblem({}, state)).toBeNull();
    expect(customerSessionProblem({}, { ...state, isActive: false })).toMatch(/deactivated/);
  });

  it('a password-less account only matches a token issued with none', () => {
    expect(customerSessionProblem({ pv: '' }, { isActive: true, stamp: '' })).toBeNull();
    expect(customerSessionProblem({ pv: passwordStamp('x') }, { isActive: true, stamp: '' })).toMatch(/password was changed/);
  });
});
