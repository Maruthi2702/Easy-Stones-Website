import { describe, expect, it } from 'vitest';
import { CANARY_HEADER, accountIdFrom, bucketOf, inCanary, parseCanary } from './lambdaCanary.ts';

const token = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('parsing the canary setting', () => {
  it('treats nothing and "all" as everyone, "none" as nobody', () => {
    expect(parseCanary(undefined)).toEqual({ kind: 'all' });
    expect(parseCanary('')).toEqual({ kind: 'all' });
    expect(parseCanary(' ALL ')).toEqual({ kind: 'all' });
    expect(parseCanary('none')).toEqual({ kind: 'none' });
  });
  it('reads users, a percent and the header together', () => {
    const rule = parseCanary(`users:${ID},${OTHER},percent:15,header`);
    expect(rule).toEqual({ kind: 'some', users: new Set([ID, OTHER]), percent: 15, header: true });
  });
  it('keeps a percent between 0 and 100', () => {
    expect(parseCanary('percent:250')).toMatchObject({ percent: 100 });
    expect(parseCanary('percent:-4')).toEqual({ kind: 'none' });
  });
  it('fails closed on something written that means nothing', () => {
    expect(parseCanary('everyone please')).toEqual({ kind: 'none' });
    expect(parseCanary('percent:abc')).toEqual({ kind: 'none' });
  });
});

describe('who a request is', () => {
  it('reads the id from a bearer token or either session cookie', () => {
    expect(accountIdFrom({ authorization: `Bearer ${token({ id: ID })}` })).toBe(ID);
    expect(accountIdFrom({ cookie: `a=1; customerToken=${encodeURIComponent(token({ id: ID, type: 'internal' }))}` })).toBe(ID);
    expect(accountIdFrom({ cookie: `adminToken=${token({ userId: OTHER })}` })).toBe(OTHER);
  });
  it('is nobody without a readable token', () => {
    expect(accountIdFrom({})).toBeNull();
    expect(accountIdFrom({ authorization: 'Bearer null' })).toBeNull();
    expect(accountIdFrom({ authorization: 'Bearer not.a-token' })).toBeNull();
    expect(accountIdFrom({ cookie: 'customerToken=a.b.c' })).toBeNull();
  });
});

describe('who goes to Lambda', () => {
  const auth = (id: string) => ({ authorization: `Bearer ${token({ id })}` });
  it('everyone, or nobody', () => {
    expect(inCanary(parseCanary('all'), {}, '1.1.1.1')).toBe(true);
    expect(inCanary(parseCanary('none'), auth(ID), '1.1.1.1')).toBe(false);
  });
  it('only the listed accounts', () => {
    const rule = parseCanary(`users:${ID}`);
    expect(inCanary(rule, auth(ID), '1.1.1.1')).toBe(true);
    expect(inCanary(rule, auth(OTHER), '1.1.1.1')).toBe(false);
    expect(inCanary(rule, {}, '1.1.1.1')).toBe(false);
  });
  it('the header opts a request in', () => {
    expect(inCanary(parseCanary('header'), { [CANARY_HEADER]: '1' }, '1.1.1.1')).toBe(true);
    expect(inCanary(parseCanary('header'), { [CANARY_HEADER]: '0' }, '1.1.1.1')).toBe(false);
  });
  it('a percent is the same people every time, and about that many', () => {
    const rule = parseCanary('percent:20');
    const ids = Array.from({ length: 1000 }, (_, i) => i.toString(16).padStart(24, '0'));
    const first = ids.map((id) => inCanary(rule, auth(id), 'x'));
    expect(ids.map((id) => inCanary(rule, auth(id), 'x'))).toEqual(first);
    const share = first.filter(Boolean).length / ids.length;
    expect(share).toBeGreaterThan(0.14);
    expect(share).toBeLessThan(0.26);
    expect(bucketOf('same')).toBe(bucketOf('same'));
  });
  it('tells people without a token apart by address', () => {
    const rule = parseCanary('percent:50');
    const hits = Array.from({ length: 200 }, (_, i) => inCanary(rule, {}, `10.0.0.${i}`)).filter(Boolean).length;
    expect(hits).toBeGreaterThan(60);
    expect(hits).toBeLessThan(140);
  });
});
