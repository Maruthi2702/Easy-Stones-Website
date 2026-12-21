/**
 * Render's old address as a signpost to the new one (docs/RENDER_RETIREMENT.md, step 5 Option A).
 *
 *   RENDER_REDIRECT_TO=https://app.easystones.com    on Render only; unset = Render behaves exactly as before
 *
 * When it is set, Render serves nothing itself:
 *   - GET / HEAD of any path answer 301 to the same path and query on the new host (a bookmark, an emailed link,
 *     a check-in QR code, a stored file's link). Sent with `Cache-Control: no-store` so browsers don't keep it:
 *     turning the switch off takes effect at once;
 *   - every other method answers 410 with JSON naming the new address. A write is never redirected: a 308 would
 *     resend the body to a host where the browser holds no session cookie and the cross-site check refuses it,
 *     so it could only fail later and more confusingly. 410 fails at once, says why, and re-sends nothing;
 *   - a few paths still answer from Render (`PASS_THROUGH`): `/api/health` (Render's health check and the
 *     keep-alive ping) and Apple's app-link file, which Apple's servers read with no redirects allowed — without
 *     it a link to the old address would stop opening the app on builds that list `applinks:easystones.onrender.com`.
 *
 * An address that isn't a plain http(s) origin is ignored with a warning (the switch stays off), so a typo can't
 * send anyone somewhere odd. Only the origin of the setting is used; the path always comes from the request, so a
 * request can never pick the host it is sent to.
 *
 * Mounted in server.ts right after the security headers and before CORS, the Lambda forwarder and the static
 * files, so with the switch on nothing behind it runs. Socket.IO is not covered: it answers on the HTTP server
 * before Express sees the request (it carries nothing once REALTIME_MODE=websocket). Server-only.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Paths Render keeps answering itself while the switch is on. */
export const PASS_THROUGH = ['/api/health', '/.well-known/apple-app-site-association'] as const;

/** The setting as an origin (`https://app.easystones.com`), or null when unset or not a usable address. */
export function redirectOrigin(setting: string | undefined): string | null {
  const raw = (setting ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return url.origin;
}

/** Whether Render still answers this path itself (exact match; a query string is ignored). */
export function passesThrough(path: string): boolean {
  const bare = path.split('?')[0].replace(/\/+$/, '') || '/';
  return (PASS_THROUGH as readonly string[]).includes(bare);
}

/** Where a request for `originalUrl` (path + query, as Express keeps it) is sent: the same path on `origin`. */
export function redirectTarget(origin: string, originalUrl: string): string {
  const pathAndQuery = originalUrl.startsWith('/') ? originalUrl : `/${originalUrl}`;
  // Always the new host followed by the request's own path: `//other.example` stays a path on `origin`.
  return `${origin}${pathAndQuery}`;
}

export const MOVED_MESSAGE = 'This address has moved. Open the app at the new address and sign in there.';

export type RenderRedirectOptions = {
  /** RENDER_REDIRECT_TO. */
  to: string | undefined;
  log?: Pick<Console, 'warn' | 'info'>;
};

/** The middleware, or null when the switch is off (so server.ts mounts nothing and nothing changes). */
export function createRenderRedirect({ to, log = console }: RenderRedirectOptions): RequestHandler | null {
  if (to === undefined || to.trim() === '') return null;
  const origin = redirectOrigin(to);
  if (!origin) {
    log.warn(`[render-redirect] RENDER_REDIRECT_TO is not an http(s) address (${JSON.stringify(to)}): switch left off`);
    return null;
  }
  log.info(`[render-redirect] on: GET/HEAD go to ${origin}, other methods answer 410`);
  return (req: Request, res: Response, next: NextFunction) => {
    if (passesThrough(req.path)) return next();
    const location = redirectTarget(origin, req.originalUrl);
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(301, location);
    res.status(410).json({ error: MOVED_MESSAGE, movedTo: origin, location });
  };
}
