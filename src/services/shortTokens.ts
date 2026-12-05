/**
 * Short-lived tokens that are good for one job only (2026-12-04, from the
 * security review).
 *
 * The page used to hold the real 10-hour session token in memory so it could
 * hand it to a socket, and any script injected into the page could read it and
 * use it anywhere. Now the page holds a **socket token** instead: signed with a
 * key derived from JWT_SECRET for that one purpose, so every other place that
 * checks a token (authenticate, the calendar link, /api/auth/verify…) sees an
 * invalid signature — the same trick the password-setup token uses. It lasts an
 * hour, carries who it is and the session version (a password change ends it),
 * and can do nothing but join the sockets.
 *
 * The real session stays in the httpOnly cookie, which scripts can't read.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export type TokenPurpose = 'socket' | 'google-calendar';

export const SOCKET_TOKEN_MINUTES = 60;
export const OAUTH_STATE_MINUTES = 10;

/** HMAC, not the raw secret, so a token for one purpose fails every other check. */
export const purposeKey = (secret: string, purpose: TokenPurpose) =>
  crypto.createHmac('sha256', String(secret)).update(`token-purpose:${purpose}`).digest('hex');

export type SessionClaims = { id?: unknown; userId?: unknown; type?: unknown; sv?: unknown; [key: string]: unknown };

/** A socket token for whoever `session` (a verified session token's claims) is. */
export function signSocketToken(session: SessionClaims, secret: string): string {
  const id = session.userId || session.id;
  const type = session.type || (session.userId ? 'internal' : undefined);
  return jwt.sign(
    { id, type, sv: Number(session.sv) || 0 },
    purposeKey(secret, 'socket'),
    { expiresIn: `${SOCKET_TOKEN_MINUTES}m` }
  );
}

/** The claims of a valid socket token, or null. */
export function readSocketToken(token: string | null | undefined, secret: string): SessionClaims | null {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, purposeKey(secret, 'socket'));
    return typeof decoded === 'string' ? null : decoded;
  } catch {
    return null;
  }
}

/** The `state` Google gets back: who started the link, for ten minutes, and nothing else. */
export function signCalendarState(userId: string, secret: string): string {
  return jwt.sign({ id: userId }, purposeKey(secret, 'google-calendar'), { expiresIn: `${OAUTH_STATE_MINUTES}m` });
}

/** Who started the link, or null for a state that is expired, forged or for something else. */
export function readCalendarState(state: string | null | undefined, secret: string): string | null {
  if (!state) return null;
  try {
    const decoded = jwt.verify(state, purposeKey(secret, 'google-calendar'));
    return typeof decoded === 'string' || !decoded.id ? null : String(decoded.id);
  } catch {
    return null;
  }
}
