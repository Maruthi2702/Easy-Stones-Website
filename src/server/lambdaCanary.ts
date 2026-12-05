/**
 * Who goes to the Lambda while a module is being moved (LAMBDA_CANARY).
 *
 * `LAMBDA_ROUTES` says which paths may go to Lambda; the canary says for whom. Without it, a
 * prefix added to LAMBDA_ROUTES moves for everybody at once. With it, the first day is one or
 * two people, then a slice, then everybody — and taking it back is one setting.
 *
 *   LAMBDA_CANARY unset or 'all'     everyone (as before)
 *   users:<id>,<id>                  only these staff / website-customer accounts
 *   percent:10                       10% of people, the same people every time (a hash of who they are)
 *   header                           only a request carrying `x-use-lambda: 1` (curl tests)
 *   none                             nobody (a quick pause that keeps LAMBDA_ROUTES as it is)
 *   users:<id>,percent:5,header      any rule that matches sends the request
 *
 * Who a request is comes from the session token, read WITHOUT checking its signature: this only
 * picks a route, and the Lambda checks the token for real. A forged token can at worst send its
 * own sender to the Lambda. A request with no token is told apart by its address.
 */
import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export type CanaryRule =
  | { kind: 'all' }
  | { kind: 'none' }
  | { kind: 'some'; users: Set<string>; percent: number; header: boolean };

export const CANARY_HEADER = 'x-use-lambda';

export function parseCanary(spec: string | null | undefined): CanaryRule {
  const text = String(spec ?? '').trim();
  if (!text || text.toLowerCase() === 'all') return { kind: 'all' };
  if (text.toLowerCase() === 'none') return { kind: 'none' };
  const users = new Set<string>();
  let percent = 0;
  let header = false;
  for (const raw of text.split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const lower = part.toLowerCase();
    if (lower === 'header') { header = true; continue; }
    if (lower.startsWith('percent:')) {
      const n = Number(part.slice('percent:'.length));
      if (Number.isFinite(n)) percent = Math.max(percent, Math.min(100, Math.max(0, n)));
      continue;
    }
    if (lower.startsWith('users:')) { const id = part.slice('users:'.length).trim(); if (id) users.add(id); continue; }
    // A bare id after `users:a,` is one more user (the list is comma-separated).
    if (/^[0-9a-f]{24}$/i.test(part)) users.add(part);
  }
  if (!users.size && !percent && !header) return { kind: 'none' }; // something was written but nothing in it counts: fail closed
  return { kind: 'some', users, percent, header };
}

const decode = (segment: string): Record<string, unknown> | null => {
  try { return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { return null; }
};

/** The account id a request's session token names (signature NOT checked), or null. */
export function accountIdFrom(headers: IncomingHttpHeaders): string | null {
  const auth = headers.authorization;
  let token = typeof auth === 'string' && auth.startsWith('Bearer ') && auth !== 'Bearer null' ? auth.slice(7) : '';
  if (!token) {
    const cookie = typeof headers.cookie === 'string' ? headers.cookie : '';
    for (const name of ['adminToken', 'customerToken']) {
      const m = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      if (m) { token = decodeURIComponent(m[1]); break; }
    }
  }
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const payload = decode(parts[1]);
  const id = payload?.userId ?? payload?.id ?? payload?.sub;
  return typeof id === 'string' && id ? id : null;
}

/** 0–99, the same for the same text every time. */
export const bucketOf = (key: string): number => createHash('sha1').update(key).digest().readUInt32BE(0) % 100;

export function inCanary(rule: CanaryRule, headers: IncomingHttpHeaders, address: string | undefined): boolean {
  if (rule.kind === 'all') return true;
  if (rule.kind === 'none') return false;
  if (rule.header && String(headers[CANARY_HEADER] ?? '').trim() === '1') return true;
  const id = accountIdFrom(headers);
  if (id && rule.users.has(id)) return true;
  if (rule.percent > 0) return bucketOf(id ?? `ip:${address ?? 'unknown'}`) < rule.percent;
  return false;
}
