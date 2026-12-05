import { describe, it, expect } from 'vitest';
import jwt from 'jsonwebtoken';
import { signSocketToken, readSocketToken, signCalendarState, readCalendarState, purposeKey } from './shortTokens.ts';

const SECRET = 'test-secret';
const session = jwt.sign({ id: 'abc', type: 'internal', sv: 3 }, SECRET, { expiresIn: '10h' });

describe('socket token', () => {
  it('carries who it is and the session version, and reads back', () => {
    const t = signSocketToken({ id: 'abc', type: 'internal', sv: 3 }, SECRET);
    expect(readSocketToken(t, SECRET)).toMatchObject({ id: 'abc', type: 'internal', sv: 3 });
  });

  it('is an hour long', () => {
    const t = signSocketToken({ id: 'abc', type: 'internal', sv: 0 }, SECRET);
    const { iat, exp } = jwt.decode(t) as { iat: number; exp: number };
    expect(exp - iat).toBe(3600);
  });

  it('is not a session: the ordinary check refuses it', () => {
    const t = signSocketToken({ id: 'abc', type: 'internal', sv: 0 }, SECRET);
    expect(() => jwt.verify(t, SECRET)).toThrow();
  });

  it('a real session is not a socket token either', () => {
    expect(readSocketToken(session, SECRET)).toBeNull();
  });

  it('is refused under another secret, when expired, and when empty', () => {
    expect(readSocketToken(signSocketToken({ id: 'abc', type: 'internal' }, 'other'), SECRET)).toBeNull();
    const old = jwt.sign({ id: 'abc' }, purposeKey(SECRET, 'socket'), { expiresIn: -10 });
    expect(readSocketToken(old, SECRET)).toBeNull();
    expect(readSocketToken('', SECRET)).toBeNull();
    expect(readSocketToken(null, SECRET)).toBeNull();
  });

  it('takes the older staff token shape (userId, no type) as internal', () => {
    const t = signSocketToken({ userId: 'old1' }, SECRET);
    expect(readSocketToken(t, SECRET)).toMatchObject({ id: 'old1', type: 'internal', sv: 0 });
  });

  it('a calendar state is not a socket token and the reverse', () => {
    expect(readSocketToken(signCalendarState('abc', SECRET), SECRET)).toBeNull();
    expect(readCalendarState(signSocketToken({ id: 'abc', type: 'internal' }, SECRET), SECRET)).toBeNull();
  });
});

describe('calendar state', () => {
  it('names who started the link', () => {
    expect(readCalendarState(signCalendarState('abc', SECRET), SECRET)).toBe('abc');
  });
  it('a session token is not a state (it cannot be replayed into the callback)', () => {
    expect(readCalendarState(session, SECRET)).toBeNull();
  });
  it('forged, expired and empty are refused', () => {
    expect(readCalendarState(signCalendarState('abc', 'other'), SECRET)).toBeNull();
    expect(readCalendarState(jwt.sign({ id: 'abc' }, purposeKey(SECRET, 'google-calendar'), { expiresIn: -5 }), SECRET)).toBeNull();
    expect(readCalendarState(undefined, SECRET)).toBeNull();
  });
});
