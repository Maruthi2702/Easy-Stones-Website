/**
 * Cross-site request check for writes (2026-12-04, from the security review).
 *
 * The session cookie is SameSite=None in production, so a browser sends it with
 * a request that another website's page started. JSON bodies are safe from that
 * (a page on another site can't send application/json without CORS asking
 * first), but a write with no body — unlock a user, void something — has
 * nothing to stop it. Browsers put an `Origin` header on every cross-site write
 * (and on same-site ones), so: a write whose Origin is neither this site nor
 * one of ours is refused.
 *
 * No Origin header at all means curl, a server, or the phone app's own fetch
 * calls — none of which a cross-site page can produce — so those pass.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

type Input = {
  method: string;
  /** The request's Origin header, if it had one. */
  origin: string | undefined;
  /** What the browser was talking to: the Host header, and X-Forwarded-Host when a proxy set one. */
  hosts: readonly (string | undefined)[];
  /** Our own other origins: localhost in development, FRONTEND_URL, GitHub Pages. */
  allowed: readonly (string | undefined)[];
};

const hostOf = (origin: string): string | null => {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
};

/** True when the write should be refused as coming from another site. */
export function isCrossSiteWrite({ method, origin, hosts, allowed }: Input): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (!origin) return false;
  // "null" is what a sandboxed frame or a file sends; it is never ours.
  const originHost = hostOf(origin);
  if (!originHost) return true;
  if (hosts.some(h => !!h && h.split(',')[0].trim().toLowerCase() === originHost)) return false;
  return !allowed.some(a => !!a && a.replace(/\/+$/, '') === origin.replace(/\/+$/, ''));
}
