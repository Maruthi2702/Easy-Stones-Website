/**
 * The headers every response carries (2026-12-04, from the security review).
 * One place, so the server and its test read the same list.
 *
 * Deliberately NOT here: a Content-Security-Policy that limits scripts and
 * images. The app loads Google Maps, Cloudinary, the S3 CDN and its sockets, and
 * a policy written without trying it on every screen would break one of them.
 * That one starts as report-only. `frame-ancestors 'self'` is safe on its own
 * and does what X-Frame-Options does (nobody else's page can frame the app).
 */

const HALF_A_YEAR_SECONDS = 180 * 24 * 60 * 60;

/** Sent on every response. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Features the app uses stay on for itself (receipt camera, location, the
  // voice assistant); the ones it never uses are shut off.
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=(self), payment=(), usb=(), bluetooth=(), serial=()'
};

/** Only over HTTPS: a browser ignores it on plain HTTP, and local development is plain HTTP. */
export const HSTS_HEADER = `max-age=${HALF_A_YEAR_SECONDS}`;

type HeaderSink = { setHeader: (name: string, value: string) => unknown };

/** Sets the headers above (and HSTS when the request came in over HTTPS). */
export function applySecurityHeaders(res: HeaderSink, secure: boolean): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (secure) res.setHeader('Strict-Transport-Security', HSTS_HEADER);
}
