/**
 * Location on the Route Planner, without asking on every visit.
 *
 * Every new visit and resource must carry a reading (src/features/location/), and the
 * form that adds one asks for it when it opens. (An "Allow location" sheet on opening
 * the app existed 2026-11-19 to 2026-11-20 and was removed at the owner's request.)
 * Everything below still holds: the browser's permission belongs to the whole site,
 * so once it's allowed the planner follows quietly.
 *
 * The browser owns the permission (a website can't grant itself location, or
 * keep it past what the browser allows), so this does the two things that are
 * ours: the map opens on the last known spot and, from 2026-11-27 (owner: "show
 * them where they are when they open the map"), asks for the position as it
 * opens — once; a refusal is remembered and only a tap on Locate asks again —
 * and, once it's allowed, follows their position quietly. "Allow" in the browser's site
 * settings is what makes that last across visits; Safari's "Allow once" and a
 * home-screen app on iPhone can still forget, and then Locate asks again.
 */

const LAST_KEY = 'rp_last_position';
const OK_KEY = 'rp_location_ok';
const REFUSED_KEY = 'rp_location_refused';

const read = (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string): void => { try { window.localStorage.setItem(key, value); } catch { /* private window: nothing remembered */ } };
const remove = (key: string): void => { try { window.localStorage.removeItem(key); } catch { /* as above */ } };

export type LatLng = { lat: number; lng: number };

const isPoint = (p: { lat?: unknown; lng?: unknown } | null | undefined): p is LatLng => Boolean(p) && Number.isFinite((p as LatLng).lat) && Number.isFinite((p as LatLng).lng) && Math.abs((p as LatLng).lat) <= 90 && Math.abs((p as LatLng).lng) <= 180;

/** The last fix this device made, { lat, lng }, or null. */
export const readLastPosition = (): LatLng | null => {
  try {
    const p = JSON.parse(read(LAST_KEY) || 'null');
    return isPoint(p) ? { lat: p.lat, lng: p.lng } : null;
  } catch { return null; }
};

// The newest reading made in this tab, kept in memory only: a link that starts "from here"
// (Directions) must use where the rep is now, never the last place they were hours ago.
const FIX_FRESH_MS = 2 * 60_000;
let fix: { point: LatLng; at: number } | null = null;
let reading = false;

/** The rep's position if one was read in the last two minutes, else null. */
export const freshPosition = (): LatLng | null => {
  const age = fix ? Date.now() - fix.at : -1; // a clock set back makes a fix "from the future": not fresh
  return fix && age >= 0 && age < FIX_FRESH_MS ? fix.point : null;
};

/**
 * Read the device's position now so a link can use it at the next tap (the tap itself never waits:
 * a link opened after a delay can be blocked as a pop-up). `ask`: also let the browser ask the
 * first time. Screens that only show a link leave it off, so opening a customer never raises a prompt.
 */
export const warmPosition = async (ask: boolean): Promise<void> => {
  if (reading || freshPosition() || typeof navigator === 'undefined' || !navigator.geolocation) return;
  reading = true;
  try {
    const permission = await locationPermission();
    if (ask ? !shouldAutoLocate(permission, locationWasRefused()) : permission !== 'granted') return;
    await new Promise<void>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => { rememberPosition({ lat: coords.latitude, lng: coords.longitude }); resolve(); },
        () => resolve(),
        { enableHighAccuracy: true, maximumAge: 30_000, timeout: 10_000 }
      );
    });
  } finally {
    reading = false;
  }
};

/**
 * A Google Maps directions link with the rep's position as the start, when one is fresh. Left to
 * guess, Google Maps in a browser often can't read the device's location and starts the route from
 * a blank or old place. A link that already has an origin, or isn't Google's, is returned as it was.
 */
export const withStart = (url: string): string => {
  const here = freshPosition();
  if (!here || !url.startsWith('https://www.google.com/maps/dir/') || /[?&]origin=/.test(url)) return url;
  return url.replace('/maps/dir/?', `/maps/dir/?origin=${encodeURIComponent(`${here.lat},${here.lng}`)}&`);
};

/** An <a> click handler: sets the link's start to where the rep is just before the browser follows it. */
export const startFromHere = (event: { currentTarget: { href: string } }): void => {
  event.currentTarget.href = withStart(event.currentTarget.href);
};

/** A fix succeeded: remember where, and that location works here. */
export const rememberPosition = ({ lat, lng }: { lat: unknown; lng: unknown }): void => {
  if (!isPoint({ lat, lng })) return;
  fix = { point: { lat: lat as number, lng: lng as number }, at: Date.now() };
  write(LAST_KEY, JSON.stringify({ lat, lng }));
  write(OK_KEY, '1');
  remove(REFUSED_KEY);
};

/** The browser said no: stop assuming it works, and don't ask again on open (Locate still can). */
export const forgetLocationOk = () => { remove(OK_KEY); write(REFUSED_KEY, '1'); };

export const locationWasOk = (): boolean => read(OK_KEY) === '1';

/** Whether the last attempt was refused, so opening the map doesn't ask again. */
export const locationWasRefused = (): boolean => read(REFUSED_KEY) === '1';

/** 'granted' | 'prompt' | 'denied' | 'unknown' (a browser that can't say). */
export type LocationPermission = PermissionState | 'unknown';

export const locationPermission = async (): Promise<LocationPermission> => {
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch { return 'unknown'; }
};

/**
 * Whether to read the position when the map opens, without a tap on Locate, so
 * the "You" dot is there straight away: yes when the browser says it's allowed,
 * and also when it says to prompt or can't say — the browser (or the app) asks
 * the first time. Never when it says denied, and not again after a refusal until
 * a tap on Locate succeeds.
 */
export const shouldAutoLocate = (permission: LocationPermission, refused: unknown): boolean =>
  permission === 'granted' || (permission !== 'denied' && !refused);

/**
 * What to tell the rep when a tap on Locate fails. Only code 1 means location is switched off;
 * a timeout (3) or "unavailable" (2) is just a read that didn't finish, so it says so and
 * changes nothing (the dot may already be showing). In the app there is no "browser".
 */
export const locationErrorMessage = (code: unknown, inApp: boolean): string => {
  if (code === 1) {
    return inApp
      ? 'Location is switched off for Easy Surfaces — turn it on in Settings → Easy Surfaces → Location.'
      : 'Location is switched off for this site — turn it on in the browser’s site settings.';
  }
  return 'Couldn’t get your location just now — try again in a moment.';
};
