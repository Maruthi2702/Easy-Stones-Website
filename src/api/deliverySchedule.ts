import { isReceivingTransfer } from '../utils/transferAccess';
// The ONLY place in the app that calls the delivery API — every component
// under src/features/delivery/ gets its data by calling the
// exported functions here, never by fetching /api/deliveries directly. Also
// owns the one Socket.IO connection this feature uses and a module-level,
// singleton cache (`scheduleCache` below) that every consumer reads from.
// See src/features/delivery/README.md for the full data-flow map —
// in particular, why a location-filtered view deliberately bypasses this
// cache instead of adding a location dimension to it.
import { API_URL } from '../config/api';
import { openLiveSocket, type LiveSocket } from './liveSocket';
import { authFetch } from './authFetch';
import { getAuthToken, setAuthToken, onAuthTokenChange } from './authToken';
import { DAYS_IN_WEEK } from '../utils/deliveryWeek';
import { isPendingDelivery, isCancelledDelivery, applyTransferPerspective } from '../utils/deliveryTypes';
import type { CurrentUser, DeliveryRecord, TruckColumn } from '../types/records';
import type { ArrivalPayload } from '../utils/transferArrival';
import { NumberTakenFailure, isNumberTakenBody } from './deliveryNumber';

export type ConnectionStatus = 'online' | 'reconnecting' | 'offline';
export type ConnectionState = { status: ConnectionStatus; lastSyncedAt: number | null };
/** What the board draws: the viewed week, Pending, Cancelled and the driver columns. */
export type ScheduleSnapshot = { deliveries: DeliveryRecord[]; pending: DeliveryRecord[]; cancelled: DeliveryRecord[]; trucks: TruckColumn[] };
export type ScheduleChange = { trucks?: boolean };
type ScopedWeek = { deliveries: DeliveryRecord[]; pending: DeliveryRecord[]; cancelled: DeliveryRecord[]; trucks: TruckColumn[] | null };

export const MAX_TRUCK_CAPACITY = 12;

export const DEFAULT_TRUCKS: TruckColumn[] = [
  { id: 'trk_1', name: 'Truck 1', driver: '', color: '#D4AF37' },
  { id: 'trk_2', name: 'Truck 2', driver: '', color: '#2F8F73' },
  { id: 'trk_3', name: 'Truck 3', driver: '', color: '#E1602A' },
  { id: 'trk_4', name: 'Truck 4', driver: '', color: '#3B82F6' },
  { id: 'trk_5', name: 'Truck 5', driver: '', color: '#8B5CF6' },
  { id: 'trk_6', name: 'Truck 6', driver: '', color: '#64748B' },
  { id: 'trk_3rd_party', name: '3rd Party Freight', driver: '', color: '#a855f7', isContract: true }
];

export const INITIAL_SAMPLE_DELIVERIES: DeliveryRecord[] = [];

// ── IN-MEMORY CACHE & REAL-TIME SOCKET LISTENER ──
// The board only ever displays one week at a time, so deliveries are cached
// per week (keyed by that week's Monday, 'YYYY-MM-DD') instead of as one flat,
// ever-growing list. Opening/refreshing loads just the current week; navigating
// to a week already visited this session serves straight from cache instead of
// re-fetching.
const scheduleCache: {
  weeks: Map<string, DeliveryRecord[]>;
  pending: DeliveryRecord[];
  pendingLoaded: boolean;
  cancelled: DeliveryRecord[];
  cancelledLoaded: boolean;
  activeWeekStart: string | null;
  activeWeekEnd: string | null;
  trucks: TruckColumn[] | null;
  viewerLocations: string[];
  listeners: Set<(snapshot: ScheduleSnapshot) => void>;
  changeListeners: Set<(detail: ScheduleChange) => void>;
  socket: LiveSocket | null;
  connection: ConnectionStatus;
  connectionListeners: Set<(state: ConnectionState) => void>;
  lastSyncedAt: number | null;
} = {
  weeks: new Map(),       // weekStart ('YYYY-MM-DD') -> deliveries[]
  pending: [],            // orders with no driver assigned — shown under every week
  pendingLoaded: false,
  cancelled: [],          // orders someone cancelled — shown under every week, below Pending
  cancelledLoaded: false,
  activeWeekStart: null,  // week currently being viewed — real-time updates & the
  activeWeekEnd: null,    // 3s poll fallback are scoped to this range only
  trucks: null,
  // The current viewer's assignedLocations ('*' for admin), kept in sync on
  // every getScheduleDataCached call. Lets upsertDeliveryIntoCache apply the
  // same origin-vs-destination transfer-date rule the server's list route
  // uses — see applyTransferPerspective in src/utils/deliveryTypes.ts.
  viewerLocations: [],
  listeners: new Set(),
  // Told "something may have changed" — every socket update, reconnect and
  // fallback poll — with no data attached. For views that aren't this cache
  // (a board narrowed to one location) and so refetch their own data instead.
  changeListeners: new Set(),
  socket: null,
  // 'online' | 'reconnecting' | 'offline'. A driver works out of cell coverage,
  // so the board has to be able to say whether what it is showing is live —
  // silently going stale is the failure that gets a stop delivered twice.
  connection: 'reconnecting',
  connectionListeners: new Set(),
  lastSyncedAt: null
};

/**
 * Forget everything the board has loaded: the weeks, Pending, Cancelled, the
 * driver columns (this tab's memory and the browser's saved copy) and the
 * remembered branch-weeks. Called when someone logs out or a different login
 * takes over the tab, so on a shared PC the next person never sees, even
 * briefly, the branches the last one could reach.
 */
export function clearScheduleCache(): void {
  scheduleCache.weeks.clear();
  scheduleCache.pending = [];
  scheduleCache.pendingLoaded = false;
  scheduleCache.cancelled = [];
  scheduleCache.cancelledLoaded = false;
  scheduleCache.activeWeekStart = null;
  scheduleCache.activeWeekEnd = null;
  scheduleCache.trucks = null;
  scheduleCache.viewerLocations = [];
  scheduleCache.lastSyncedAt = null;
  scopedWeeks.clear();
  scopedTrucks.clear();
  clearDriversCache();
}

function setConnectionStatus(status: ConnectionStatus): void {
  if (scheduleCache.connection === status) return;
  scheduleCache.connection = status;
  scheduleCache.connectionListeners.forEach(cb => {
    try {
      cb({ status, lastSyncedAt: scheduleCache.lastSyncedAt });
    } catch {
      // a listener throwing must not stop the others being told
    }
  });
}

/**
 * Watch the live-connection state. Returns an unsubscribe function and fires
 * once immediately, so a component mounting mid-outage renders the truth rather
 * than waiting for the next transition.
 */
export function subscribeScheduleConnection(callback: (state: ConnectionState) => void): () => void {
  scheduleCache.connectionListeners.add(callback);
  try {
    callback({ status: scheduleCache.connection, lastSyncedAt: scheduleCache.lastSyncedAt });
  } catch {
    // as above
  }
  return () => {
    scheduleCache.connectionListeners.delete(callback);
  };
}

export function getScheduleConnection(): ConnectionState {
  return { status: scheduleCache.connection, lastSyncedAt: scheduleCache.lastSyncedAt };
}

/**
 * Pull the viewed week again, now. The socket normally keeps the board current;
 * this is the manual override for when someone doesn't trust what they're
 * looking at — the one thing a driver reliably reaches for on a bad signal.
 */
export async function refreshScheduleNow(): Promise<DeliveryRecord[]> {
  await refreshActiveWeek();
  return getActiveWeekDeliveries();
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getActiveWeekDeliveries(): DeliveryRecord[] {
  if (!scheduleCache.activeWeekStart) return [];
  return scheduleCache.weeks.get(scheduleCache.activeWeekStart) || [];
}

// Pending means no driver assigned yet — such an order has no truck column to
// sit in, so it waits in the Pending list until one is chosen. Will calls and
// customer drop-offs are the exceptions, since neither ever gets a driver.
// The rule itself (and its tests) live in src/utils/deliveryTypes.ts, shared
// with the board so the two cannot drift; it must also stay the complement of
// the server's week query in GET /api/deliveries.

// Merge a single created/updated delivery into whichever cached week(s) it
// belongs to (and remove it from any cached week it no longer belongs to,
// e.g. if its date was edited).
function upsertDeliveryIntoCache(rawDelivery: DeliveryRecord | null | undefined): void {
  if (!rawDelivery || !rawDelivery.id) return;
  rawDelivery = { ...rawDelivery, receivingOnly: isReceivingTransfer({ assignedLocations: scheduleCache.viewerLocations }, rawDelivery) } as DeliveryRecord;
  // Raw record as the server stored it (ship date, real location) — reshaped
  // to the current viewer's perspective before it's bucketed, the same way
  // GET /api/deliveries reshapes its list for a destination branch looking
  // at an inbound transfer. Without this, editing a transfer's expected
  // arrival date left the card under its old date on the destination's
  // board — both this session's own save and every other socket-connected
  // board's `delivery_update` handler go through this one function.
  const delivery = applyTransferPerspective(rawDelivery, scheduleCache.viewerLocations) as DeliveryRecord;
  for (const [weekStart, list] of scheduleCache.weeks.entries()) {
    if (list.some(d => d.id === delivery.id)) {
      scheduleCache.weeks.set(weekStart, list.filter(d => d.id !== delivery.id));
    }
  }
  scheduleCache.pending = scheduleCache.pending.filter(d => d.id !== delivery.id);
  scheduleCache.cancelled = scheduleCache.cancelled.filter(d => d.id !== delivery.id);

  // Checked before isPendingDelivery: a cancelled ticket can have no truckId
  // (would otherwise read as pending) or still carry one (would otherwise
  // read as on the board) — either way it belongs here until it's restored.
  if (isCancelledDelivery(delivery)) {
    scheduleCache.cancelled = [delivery, ...scheduleCache.cancelled];
    return;
  }

  // Assigning a driver moves the order out of the list and onto that week;
  // unassigning moves it back.
  if (isPendingDelivery(delivery)) {
    scheduleCache.pending = [delivery, ...scheduleCache.pending];
    return;
  }
  for (const weekStart of scheduleCache.weeks.keys()) {
    // Spans the whole week, Monday to Sunday. This used to stop at +4
    // (Friday), which silently dropped a weekend delivery on its way into the
    // cache: the record saved and broadcast fine, matched no cached week
    // here, and so never reached the board until a full reload refetched the
    // range. The fetch range agreeing about weekends isn't enough on its own
    // — this merge path has to agree too.
    const weekEnd = addDaysToDateStr(weekStart, DAYS_IN_WEEK - 1);
    if (delivery.date && delivery.date >= weekStart && delivery.date <= weekEnd) {
      scheduleCache.weeks.set(weekStart, [...(scheduleCache.weeks.get(weekStart) || []), delivery]);
      break;
    }
  }
}

function removeDeliveryFromCache(id: string): void {
  for (const [weekStart, list] of scheduleCache.weeks.entries()) {
    if (list.some(d => d.id === id)) {
      scheduleCache.weeks.set(weekStart, list.filter(d => d.id !== id));
    }
  }
  scheduleCache.pending = scheduleCache.pending.filter(d => d.id !== id);
  scheduleCache.cancelled = scheduleCache.cancelled.filter(d => d.id !== id);
}

async function refreshActiveWeek(): Promise<void> {
  if (!scheduleCache.activeWeekStart || !scheduleCache.activeWeekEnd) return;
  const [list, pendingList, cancelledList] = await Promise.all([
    getDeliveriesForRange(scheduleCache.activeWeekStart, scheduleCache.activeWeekEnd),
    getPendingDeliveries(),
    getCancelledDeliveries()
  ]);
  const weekChanged = JSON.stringify(list) !== JSON.stringify(scheduleCache.weeks.get(scheduleCache.activeWeekStart) || []);
  const pendingChanged = JSON.stringify(pendingList) !== JSON.stringify(scheduleCache.pending);
  const cancelledChanged = JSON.stringify(cancelledList) !== JSON.stringify(scheduleCache.cancelled);
  if (weekChanged) scheduleCache.weeks.set(scheduleCache.activeWeekStart, list);
  if (pendingChanged) scheduleCache.pending = pendingList;
  if (cancelledChanged) scheduleCache.cancelled = cancelledList;
  scheduleCache.lastSyncedAt = Date.now();
  if (weekChanged || pendingChanged || cancelledChanged) notifyScheduleListeners();
}

// Polling is only a fallback for when the socket connection is actually down —
// not a constant background drip. Real-time updates come from the socket; this
// just catches up once the connection is (re)established, or bridges the gap
// while it's disconnected/reconnecting.
let pollIntervalId: ReturnType<typeof setInterval> | null = null;

function startPolling() {
  if (pollIntervalId) return;
  pollIntervalId = setInterval(() => {
    // A poll that lands is the board still being current, even with the socket
    // down — worth saying, because "reconnecting" and "not updating at all" are
    // very different things to be looking at a delivery list through.
    refreshActiveWeek()
      .then(() => setConnectionStatus('reconnecting'))
      .catch(() => setConnectionStatus('offline'));
    notifyScheduleChange();
  }, 3000);
}

function stopPolling() {
  if (pollIntervalId) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
  }
}

// Proves who this socket belongs to so the server can join it to the room(s)
// for its actual assigned location(s) — delivery_update carries customer
// names/addresses/pricing per branch, so it isn't broadcast to every connected
// socket. Sent on every (re)connect, since a fresh connection joins no rooms,
// and whenever the session changes. The server leaves the old rooms first and
// answers whether it worked:
//   ok   → real-time updates flow; the fallback poll can stop.
//   no   → the token was expired or refused. Fetch a fresh one from the
//          session cookie and try once more; meanwhile keep polling, so the
//          board still updates instead of silently freezing. With no token at
//          all (signed out) it just leaves its rooms and stays quiet.
let joinRetried = false;
function joinDeliveryRooms() {
  const socket = scheduleCache.socket;
  if (!socket) return;
  const token = getAuthToken();
  socket.emit('join_delivery_rooms', { token }, async (res: { ok?: boolean } | undefined) => {
    if (res?.ok) {
      joinRetried = false;
      if (socket.connected) stopPolling();
      return;
    }
    // Signed out: the server has dropped this socket from every room, which
    // is the point. Polling now would only hit 401s for a session that's gone.
    if (!token) {
      stopPolling();
      return;
    }
    startPolling();
    if (joinRetried) return;
    joinRetried = true;
    try {
      const r = await fetch(`${API_URL}/api/auth/token`, { credentials: 'include' });
      const data = r.ok ? await r.json() : null;
      // A different token triggers onAuthTokenChange, which rejoins.
      if (data?.token && data.token !== token) setAuthToken(data.token);
    } catch {
      // Stay on polling; the next reconnect tries again.
    }
  });
}

function initScheduleSocket() {
  if (scheduleCache.socket) return;
  try {
    scheduleCache.socket = openLiveSocket({
      // Keep trying for as long as the page is open. This used to give up
      // after 10 attempts (~40s) — shorter than a deploy restart — and the
      // board then lived on the 3-second fallback poll for the rest of the
      // day instead of getting back to real-time updates.
      reconnection: { attempts: Infinity, delay: 1000, delayMax: 10000 }
    });

    // Assume disconnected until the socket proves otherwise — covers both an
    // initial connection that's slow/fails, and later drops.
    startPolling();

    scheduleCache.socket.on('connect', () => {
      setConnectionStatus('online');
      // Polling stops once the server confirms this socket is in its rooms
      // (joinDeliveryRooms), not merely connected: a connected socket that
      // isn't in any room receives nothing, and used to sit there looking
      // live with the fallback poll switched off.
      joinDeliveryRooms();
      // Re-sync the currently viewed week on connection / reconnection, in case
      // any updates were missed while offline.
      refreshActiveWeek();
      notifyScheduleChange();
    });

    // The session behind the join changed — signed out, signed back in, or a
    // different person on this tab. Rejoin with the new token (or none), so
    // the board follows the person now using it instead of the one who first
    // opened it, until a reload.
    onAuthTokenChange(() => {
      if (scheduleCache.socket?.connected) joinDeliveryRooms();
    });

    scheduleCache.socket.on('disconnect', () => {
      setConnectionStatus('reconnecting');
      startPolling();
    });

    scheduleCache.socket.on('connect_error', () => {
      setConnectionStatus('offline');
      startPolling();
    });

    // The socket can take its reconnect delay to notice a tunnel; the browser
    // knows at once. Trust it for the bad news, but never for the good — only
    // a completed round trip proves the server is actually reachable again.
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => setConnectionStatus('offline'));
      window.addEventListener('online', () => {
        setConnectionStatus('reconnecting');
        refreshActiveWeek().catch(() => setConnectionStatus('offline'));
        notifyScheduleChange();
      });
      if (window.navigator && window.navigator.onLine === false) {
        setConnectionStatus('offline');
      }
    }

    scheduleCache.socket.on('delivery_update', (payload: { type?: string; id?: string; delivery?: DeliveryRecord } | null) => {
      if (!payload) return;
      if (payload.type === 'delete' && payload.id) {
        removeDeliveryFromCache(payload.id);
        notifyScheduleListeners();
      } else if (payload.type === 'upsert' && payload.delivery) {
        upsertDeliveryIntoCache(payload.delivery);
        notifyScheduleListeners();
      }
      notifyScheduleChange();
    });

    scheduleCache.socket.on('truck_update', () => {
      notifyScheduleChange({ trucks: true });
      getDriverUsers(null, [], { force: true }).then(drivers => {
        if (drivers && drivers.length > 0) {
          scheduleCache.trucks = drivers;
          notifyScheduleListeners();
        }
      });
    });
  } catch (err) {
    console.warn('[schedule] Socket init error:', err);
  }
}

function notifyScheduleListeners() {
  scheduleCache.listeners.forEach(cb => {
    try {
      cb({
        deliveries: getActiveWeekDeliveries(),
        pending: scheduleCache.pending,
        cancelled: scheduleCache.cancelled,
        trucks: scheduleCache.trucks || []
      });
    } catch {
      // one listener throwing must not stop the others being told
    }
  });
}

function notifyScheduleChange(detail: ScheduleChange = {}): void {
  // Every remembered branch-week may now be out of date — they're shown
  // straight away on return but refreshed quietly behind (see
  // peekLocationScopedWeek). The week on screen refetches anyway.
  markScopedWeeksStale(detail);
  scheduleCache.changeListeners.forEach(cb => {
    try {
      cb(detail);
    } catch {
      // one listener throwing must not stop the others being told
    }
  });
}

/**
 * Hear that the schedule may have changed (`{ trucks: true }` when the driver
 * list did), without being handed the shared cache's data — for a view that
 * refetches its own, like the board narrowed to one location. Starts the
 * socket if nothing else has. Returns an unsubscribe function.
 */
export function subscribeScheduleChanges(callback: (detail: ScheduleChange) => void): () => void {
  initScheduleSocket();
  scheduleCache.changeListeners.add(callback);
  return () => {
    scheduleCache.changeListeners.delete(callback);
  };
}

export function subscribeScheduleCache(callback: (snapshot: ScheduleSnapshot) => void): () => void {
  initScheduleSocket();
  scheduleCache.listeners.add(callback);
  return () => {
    scheduleCache.listeners.delete(callback);
  };
}

// ── COLUMN ORDER PER BRANCH (src/utils/deliveryColumns.ts) ──
// `{ Seattle: ['drv_angel', …], … }`; a branch missing or empty uses the
// default order. A failed read is `{}` — the board still draws, just in the
// default order.
export async function getDeliveryColumnOrders(): Promise<Record<string, string[]>> {
  try {
    const res = await authFetch(`${API_URL}/api/delivery-columns`);
    if (!res.ok) return {};
    const data = await res.json();
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    console.warn('[schedule] getDeliveryColumnOrders error:', err);
    return {};
  }
}

/** Save a branch's order (an empty list = back to the default). Throws with the server's message. */
export async function saveDeliveryColumnOrder(location: string, columns: string[]): Promise<string[]> {
  const res = await authFetch(`${API_URL}/api/delivery-columns/${encodeURIComponent(location)}`, {
    method: 'PUT',
    body: JSON.stringify({ columns })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Couldn’t save the column order.');
  return body.columns || [];
}

/** Hear that an admin changed a branch's column order. Returns an unsubscribe function. */
export function subscribeDeliveryColumns(callback: (payload: unknown) => void): () => void {
  initScheduleSocket();
  const socket = scheduleCache.socket;
  if (!socket) return () => {};
  socket.on('delivery_columns_update', callback);
  return () => { socket.off('delivery_columns_update', callback); };
}

export function getScheduleCacheSync() {
  return {
    deliveries: getActiveWeekDeliveries(),
    pending: scheduleCache.pending,
    cancelled: scheduleCache.cancelled,
    trucks: scheduleCache.trucks,
    isLoaded: Boolean(scheduleCache.activeWeekStart && scheduleCache.weeks.has(scheduleCache.activeWeekStart))
  };
}

// Sync helpers for a given week's initial React state, before it becomes "active"
// (i.e. before getScheduleDataCached has been called for it).
export function isWeekCached(weekStart: string): boolean {
  return scheduleCache.weeks.has(weekStart);
}

export function getCachedWeekDeliveries(weekStart: string): DeliveryRecord[] {
  return scheduleCache.weeks.get(weekStart) || [];
}

export async function getScheduleDataCached(currentUser: CurrentUser | null = null, weekStart: string, weekEnd: string, forceRefresh = false) {
  initScheduleSocket();

  // Refreshed on every call (mount, week nav) — cheap, and it's what keeps
  // upsertDeliveryIntoCache's transfer-perspective check current even when
  // this call itself serves straight from cache below.
  scheduleCache.viewerLocations = currentUser?.assignedLocations || [];

  scheduleCache.activeWeekStart = weekStart;
  scheduleCache.activeWeekEnd = weekEnd;

  // Trucks are small and shared across every week — load once, reuse.
  if (!scheduleCache.trucks || forceRefresh) {
    const userLocation = currentUser?.location || null;
    const userAssignedLocations = currentUser?.assignedLocations || [];
    scheduleCache.trucks = (await getDriverUsers(userLocation, userAssignedLocations, { force: forceRefresh })) || [];
  }

  if (scheduleCache.weeks.has(weekStart) && !forceRefresh) {
    notifyScheduleListeners();
    return {
      deliveries: scheduleCache.weeks.get(weekStart),
      pending: scheduleCache.pending,
      cancelled: scheduleCache.cancelled,
      trucks: scheduleCache.trucks
    };
  }

  const [list, pendingList, cancelledList] = await Promise.all([
    getDeliveriesForRange(weekStart, weekEnd),
    // Pending/Cancelled belong to no week, so each is only fetched when there
    // is nothing cached yet or the caller explicitly asked for fresh data.
    (scheduleCache.pendingLoaded && !forceRefresh) ? Promise.resolve(scheduleCache.pending) : getPendingDeliveries(),
    (scheduleCache.cancelledLoaded && !forceRefresh) ? Promise.resolve(scheduleCache.cancelled) : getCancelledDeliveries()
  ]);
  scheduleCache.weeks.set(weekStart, list || []);
  scheduleCache.pending = pendingList || [];
  scheduleCache.pendingLoaded = true;
  scheduleCache.cancelled = cancelledList || [];
  scheduleCache.cancelledLoaded = true;
  scheduleCache.lastSyncedAt = Date.now();
  // A completed round trip is the only proof the server is reachable — the
  // socket may still be mid-handshake at this point.
  if (scheduleCache.connection === 'offline') setConnectionStatus('reconnecting');

  notifyScheduleListeners();

  return {
    deliveries: scheduleCache.weeks.get(weekStart),
    pending: scheduleCache.pending,
    cancelled: scheduleCache.cancelled,
    trucks: scheduleCache.trucks
  };
}

// ── LOCATION-FILTERED SCHEDULE (a multi-location user's board narrowed to
// one branch — their home location by default) ──
// Deliberately separate from getScheduleDataCached rather than a parameter
// on it: this never reads or writes scheduleCache.weeks/pending/trucks, so
// switching the location filter on and off can't corrupt the shared,
// live-updating "All Locations" cache every other consumer (this board's
// default view, the driver view, etc.) relies on.
//
// Each call is a fresh fetch rather than a merge of socket events: the board
// stays live by refetching through this whenever subscribeScheduleChanges
// says something changed (see src/features/delivery/useScheduleData.ts), so which tickets a
// branch sees is decided by the server's own location rules every time
// rather than re-implemented here. `includeTrucks: false` skips the driver
// list for those refetches — it only changes on truck_update.
export async function getLocationScopedScheduleData(weekStart: string, weekEnd: string, location: string, { includeTrucks = true }: { includeTrucks?: boolean } = {}): Promise<ScopedWeek> {
  const [trucks, deliveries, pending, cancelled] = await Promise.all([
    includeTrucks ? getDriverUsers(location, [location], { force: true }) : null,
    getDeliveriesForRange(weekStart, weekEnd, location),
    getPendingDeliveries(location),
    getCancelledDeliveries(location)
  ]);
  const data: ScopedWeek = { trucks: includeTrucks ? (trucks || []) : null, deliveries: deliveries || [], pending: pending || [], cancelled: cancelled || [] };
  rememberScopedWeek(weekStart, location, data);
  return data;
}

// ── Remembered branch-weeks ──────────────────────────────────────────────
// The branch-filtered board used to refetch — with a spinner — every time
// someone stepped to another week and back. Each week it loads is kept here
// so returning is instant. Kept honest by the live updates: any change
// notification (a delivery_update, a reconnect, a fallback poll) marks every
// remembered week stale, so a stale one is shown at once and refreshed quietly
// behind; one untouched since it was fetched is shown with no request at all.
// SCOPED_WEEK_TTL is the backstop for an update that never arrived.
const SCOPED_WEEK_TTL = 10 * 60 * 1000;
const SCOPED_WEEK_MAX = 40;
const scopedWeeks = new Map<string, { deliveries: DeliveryRecord[]; pending: DeliveryRecord[]; cancelled: DeliveryRecord[]; at: number; stale: boolean }>(); // `${location}|${weekStart}`
const scopedTrucks = new Map<string, TruckColumn[]>(); // location → driver columns

const scopedKey = (weekStart: string, location: string) => `${location}|${weekStart}`;

function rememberScopedWeek(weekStart: string, location: string, data: ScopedWeek): void {
  const key = scopedKey(weekStart, location);
  scopedWeeks.delete(key); // re-insert so the Map's order is least-recently-loaded first
  scopedWeeks.set(key, { deliveries: data.deliveries, pending: data.pending, cancelled: data.cancelled, at: Date.now(), stale: false });
  if (data.trucks) scopedTrucks.set(location, data.trucks);
  while (scopedWeeks.size > SCOPED_WEEK_MAX) scopedWeeks.delete(scopedWeeks.keys().next().value as string);
}

function markScopedWeeksStale({ trucks = false }: ScheduleChange = {}): void {
  scopedWeeks.forEach(entry => { entry.stale = true; });
  if (trucks) scopedTrucks.clear();
}

/**
 * A branch-week this session already loaded, to paint without a spinner:
 * `{ deliveries, pending, cancelled, trucks, fresh }`, or null if it was never
 * loaded. `fresh` is false when something changed since (or it's older than
 * SCOPED_WEEK_TTL) — show it, then refetch quietly. `trucks` is null when the
 * branch's driver columns need fetching again.
 */
export function peekLocationScopedWeek(weekStart: string, location: string): (ScopedWeek & { fresh: boolean }) | null {
  const entry = scopedWeeks.get(scopedKey(weekStart, location));
  if (!entry) return null;
  const trucks = scopedTrucks.get(location) || null;
  return {
    deliveries: entry.deliveries,
    pending: entry.pending,
    cancelled: entry.cancelled,
    trucks,
    fresh: !entry.stale && Boolean(trucks) && Date.now() - entry.at < SCOPED_WEEK_TTL
  };
}

// ── GET TRUCKS ──
export async function getTrucks(): Promise<TruckColumn[]> {
  try {
    const res = await authFetch(`${API_URL}/api/trucks`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch (err) {
    console.warn('[schedule] getTrucks error:', err);
  }
  return DEFAULT_TRUCKS;
}

// ── GET DRIVERS FROM USERS TAB (filtered by location) ──
const TRUCK_COLORS = ['#D4AF37', '#2F8F73', '#E1602A', '#3B82F6', '#8B5CF6', '#64748B', '#10B981', '#F59E0B'];

// Drivers change rarely but cost a full round trip on every page load, which is
// pure latency against a remote database. Persist the resolved list so a reload
// paints immediately; truck_update and an explicit refresh both bypass this.
// Bumped to v2 when driver names started coming from Display Name: entries
// written by an older build hold the previous names, and a version bump drops
// them everywhere at once instead of waiting out each browser's TTL.
// Bumped to v3 after a build briefly keyed columns by user _id instead of
// `drv_<username>`: those entries match no delivery's truckId, so a board
// painting from one shows every column empty. They have to be retired on sight
// rather than left to expire.
// Bumped to v4 when deactivated drivers started arriving marked `inactive`:
// a v3 entry would show a former driver as current until it expired.
const DRIVERS_CACHE_PREFIX = 'drivers_cache_v4:';
const DRIVERS_CACHE_TTL = 10 * 60 * 1000;

/**
 * Drop every cached driver list. Renaming or adding a user changes what the
 * board shows, and a 10-minute TTL is far too long to wait to see your own
 * edit — Users & Roles calls this on save, and the server emits `truck_update`
 * so other people's open boards refetch too.
 */
export function clearDriversCache(): void {
  try {
    Object.keys(localStorage)
      .filter(k => k.startsWith(DRIVERS_CACHE_PREFIX))
      .forEach(k => localStorage.removeItem(k));
  } catch {
    // storage unavailable — nothing cached to clear
  }
}

const readDriversCache = (key: string): TruckColumn[] | null => {
  try {
    const raw = localStorage.getItem(DRIVERS_CACHE_PREFIX + key);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw);
    if (!Array.isArray(data) || Date.now() - ts > DRIVERS_CACHE_TTL) return null;
    return data;
  } catch {
    return null;
  }
};

const writeDriversCache = (key: string, data: TruckColumn[]): void => {
  try {
    localStorage.setItem(DRIVERS_CACHE_PREFIX + key, JSON.stringify({ data, ts: Date.now() }));
  } catch {
    // storage full or unavailable — the list is only ever a cache
  }
};

export async function getDriverUsers(userLocation: string | null = null, userAssignedLocations: string[] = [], { force = false }: { force?: boolean } = {}): Promise<TruckColumn[] | null> {
  const cacheKey = [userLocation || '', ...(userAssignedLocations || [])].join('|');
  if (!force) {
    const cached = readDriversCache(cacheKey);
    if (cached) {
      // Stale-while-revalidate. The board paints instantly from cache, but a
      // driver's name is not the kind of thing that should be allowed to sit
      // wrong for the rest of the TTL — refetch in the background and correct
      // the columns in place if anything actually changed.
      fetchDriverUsers(cacheKey, userLocation, userAssignedLocations)
        .then(fresh => {
          if (!fresh || JSON.stringify(fresh) === JSON.stringify(cached)) return;
          scheduleCache.trucks = fresh;
          notifyScheduleListeners();
        })
        .catch(() => {});
      return cached;
    }
  }

  return fetchDriverUsers(cacheKey, userLocation, userAssignedLocations);
}

type DriverUser = { username: string; name?: string; isActive?: boolean; isDeliveryDriver?: boolean; location?: string; assignedLocations?: string[] };

async function fetchDriverUsers(cacheKey: string, userLocation: string | null = null, userAssignedLocations: string[] = []): Promise<TruckColumn[] | null> {
  try {
    const res = await authFetch(`${API_URL}/api/salesreps`);
    if (!res.ok) throw new Error('Failed to fetch users');
    const payload = await res.json();
    const allUsers: DriverUser[] = payload.data || payload || [];

    // The truck columns: users whose role has Users & Roles → Delivery
    // Schedule → Driver view — the same switch that gives them the driver
    // screen (src/utils/deliveryAccess.ts). /api/salesreps works it out per
    // user. It used to be users whose role was named driver or logistics.
    // Deactivated drivers stay in the list, marked `inactive`: the board
    // shows their column only on weeks they have orders (their history, and
    // anything still to hand over), and nothing new can be given to them.
    let drivers = allUsers.filter(u => u.isDeliveryDriver === true);

    // Filter to users assigned to the current user's location
    if (userLocation || userAssignedLocations.length > 0) {
      const filterLocs: string[] = userAssignedLocations.length > 0
        ? userAssignedLocations
        : [userLocation as string];

      if (!filterLocs.includes('*')) {
        drivers = drivers.filter(u => {
          const driverLocs: string[] = u.assignedLocations || (u.location ? [u.location] : []);
          if (driverLocs.includes('*')) return true;
          return driverLocs.some(loc => filterLocs.includes(loc));
        });
      }
    }

    if (drivers.length === 0) return null;

    const mapped: TruckColumn[] = drivers.map((u, idx) => ({
      // `drv_<username>`, always — never the user's _id. Every delivery ever
      // saved carries a truckId in this form, and BoardGrid matches stops to
      // columns on it exactly, so an id from any other scheme empties the whole
      // board. This used to read `u._id || ...`, which was safe only for as long
      // as /api/salesreps happened not to return _id; the day it did, every
      // column stopped matching its own stops. The username is used verbatim,
      // spaces and all ('3rd party - delivery'), because that is what is stored.
      id: `drv_${u.username}`,
      name: u.name || u.username,
      driver: u.name || u.username,
      color: TRUCK_COLORS[idx % TRUCK_COLORS.length],
      username: u.username,
      inactive: u.isActive === false,
      location: u.location || (u.assignedLocations?.[0] || '')
    }));
    writeDriversCache(cacheKey, mapped);
    return mapped;
  } catch (err) {
    console.warn('[schedule] getDriverUsers error:', err);
    return null;
  }
}

// ── SAVE TRUCKS ──
export async function saveTrucks(trucks: TruckColumn[]): Promise<TruckColumn[]> {
  try {
    await authFetch(`${API_URL}/api/trucks`, {
      method: 'POST',
      body: JSON.stringify({ trucks })
    });
  } catch (err) {
    console.warn('[schedule] saveTrucks error:', err);
  }
  return trucks;
}

// ── GET DELIVERIES FOR A DATE RANGE (100% MONGODB DATABASE) ──
// startDate/endDate are 'YYYY-MM-DD'. Used to fetch exactly one displayed week
// instead of the entire delivery history.
export async function getDeliveriesForRange(startDate: string, endDate: string, location: string | null = null): Promise<DeliveryRecord[]> {
  try {
    localStorage.removeItem('manifest_deliveries');
    localStorage.removeItem('manifest_trucks');
  } catch {
    // leftovers from the pre-database build; storage may be unavailable
  }

  try {
    const params = new URLSearchParams({ startDate, endDate });
    if (location) params.set('location', location);
    const res = await authFetch(`${API_URL}/api/deliveries?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
      throw new Error('Malformed delivery list response');
    }
    throw new Error(`Delivery list request failed (${res.status})`);
  } catch (err) {
    // Deliberately rethrown rather than answered with []. An empty array is
    // indistinguishable from a day with nothing on it, and a driver shown "no
    // stops" because of one dropped request is how a delivery gets missed.
    console.error('[schedule] getDeliveriesForRange API error:', err);
    throw err;
  }
}

// ── GET PENDING DELIVERIES (no agreed date yet) ──
export async function getPendingDeliveries(location: string | null = null): Promise<DeliveryRecord[]> {
  try {
    const params = new URLSearchParams({ pending: 'true' });
    if (location) params.set('location', location);
    const res = await authFetch(`${API_URL}/api/deliveries?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
      throw new Error('Malformed pending list response');
    }
    throw new Error(`Pending list request failed (${res.status})`);
  } catch (err) {
    console.error('[schedule] getPendingDeliveries API error:', err);
    throw err;
  }
}

// ── GET CANCELLED DELIVERIES ──
export async function getCancelledDeliveries(location: string | null = null): Promise<DeliveryRecord[]> {
  try {
    const params = new URLSearchParams({ cancelled: 'true' });
    if (location) params.set('location', location);
    const res = await authFetch(`${API_URL}/api/deliveries?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) return data;
      throw new Error('Malformed cancelled list response');
    }
    throw new Error(`Cancelled list request failed (${res.status})`);
  } catch (err) {
    console.error('[schedule] getCancelledDeliveries API error:', err);
    throw err;
  }
}

// ── SAVE / UPDATE DELIVERY (100% MONGODB DATABASE) ──
// Deliberately rethrown rather than swallowed to stale cache — the delivery
// modal awaits this and only closes once it resolves, so a save that fails
// silently here used to look like a success and discard what was typed.
/**
 * Save one delivery's ePOD (and mark it completed) — nothing else of the
 * ticket is sent or written, so edits made to it while someone was signing
 * survive, and a stale or partly loaded copy can't overwrite them.
 */
export async function saveDeliveryPod(id: string, pod: unknown): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries/${encodeURIComponent(id)}/pod`, {
    method: 'PATCH',
    body: JSON.stringify({ pod })
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || body.message || `Could not save the proof of delivery (${res.status}).`);
  }
  const updated = await res.json();
  if (!updated || !updated.id) throw new Error('Malformed delivery save response');
  upsertDeliveryIntoCache(updated);
  notifyScheduleListeners();
  return getActiveWeekDeliveries();
}

export async function saveDelivery(delivery: Partial<DeliveryRecord>): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries`, {
    method: 'POST',
    body: JSON.stringify(delivery)
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // The deliveries routes answer { error }; reading only `message` hid the
    // server's reason ("Transfer From and Transfer To can’t be the same
    // branch.", "You do not have access to that location") behind a status code.
    if (res.status === 409 && isNumberTakenBody(body)) throw new NumberTakenFailure(body);
    throw new Error(body.error || body.message || `Could not save the delivery (${res.status}).`);
  }
  const updated = await res.json();
  if (!updated || !updated.id) throw new Error('Malformed delivery save response');
  upsertDeliveryIntoCache(updated);
  notifyScheduleListeners();
  return getActiveWeekDeliveries();
}

// ── GET SINGLE DELIVERY WITH FULL POD DATA (signatures/photos excluded from list fetches) ──
export async function getDeliveryById(id: string): Promise<DeliveryRecord | null> {
  try {
    const res = await authFetch(`${API_URL}/api/deliveries/${id}`);
    if (res.ok) {
      return await res.json();
    }
    console.warn('[schedule] getDeliveryById response not OK:', res.status);
  } catch (err) {
    console.error('[schedule] getDeliveryById API error:', err);
  }
  return null;
}

// ── SEARCH ORDERS (SO# / invoice # / company, every date) ──
// Not cached and not part of scheduleCache: it's a one-off lookup across all
// dates, not a view of the board. Throws on failure so the search box can say
// so instead of showing "no matches". `signal` lets a newer keystroke cancel
// an older request still in flight.
export async function searchDeliveries(query: string, { signal }: { signal?: AbortSignal } = {}): Promise<DeliveryRecord[]> {
  const params = new URLSearchParams({ q: query });
  const res = await authFetch(`${API_URL}/api/deliveries/search?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return res.json();
}

// ── DELETE DELIVERY (100% MONGODB DATABASE) ──
// Throws when the ticket wasn't deleted, with `userMessage` to show. It used
// to swallow every failure and return the list, so the Delivery form closed as
// if the delete had worked while the ticket stayed on the board.
export async function deleteDelivery(id: string): Promise<DeliveryRecord[]> {
  let failure: string;
  try {
    const res = await authFetch(`${API_URL}/api/deliveries/${id}`, { method: 'DELETE' });
    if (res.ok) {
      removeDeliveryFromCache(id);
      notifyScheduleListeners();
      return getActiveWeekDeliveries();
    }
    // 403 is reachable if the role's delete permission was revoked mid-session.
    failure = res.status === 403
      ? "You don't have permission to delete deliveries. Ask an administrator to grant Delivery Schedule → Delete for your role."
      : 'Couldn’t delete it. Try again.';
    if (res.status !== 403) console.error('[schedule] deleteDelivery API failed with status:', res.status);
  } catch (err) {
    console.error('[schedule] deleteDelivery API error:', err);
    failure = 'Couldn’t delete it — check your connection and try again.';
  }

  // The board may be out of date; bring it back in line before reporting.
  await refreshActiveWeek().catch(() => {});
  const error: Error & { userMessage?: string } = new Error(failure);
  error.userMessage = failure;
  throw error;
}

// ── UPDATE DELIVERY STATUS ──
// Sends the status alone, not the whole record. Echoing a cached delivery back
// through POST /api/deliveries meant a driver tapping "Running Late" wrote every
// other field as their browser last saw it — quietly reverting an address or a
// time the office had changed in the meantime. It also can't be done offline in
// any honest way, so a failure is raised rather than swallowed.
/** An inbound receipt edit never echoes the sender's shipping fields. */
export async function updateIncomingTransfer(id: string, fields: { expectedArrivalDate?: string; numberOfSlabs?: number; status?: string }): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries/${encodeURIComponent(id)}/receiving`, { method: 'PATCH', body: JSON.stringify(fields) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not update the incoming transfer.');
  upsertDeliveryIntoCache(body);
  notifyScheduleListeners();
  return getActiveWeekDeliveries();
}

/**
 * Log arrival (POST /api/deliveries/arrivals): a transfer the sending branch
 * never logged, recorded where it arrived. Throws with the server's reason.
 */
export async function logTransferArrival(payload: ArrivalPayload): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries/arrivals`, { method: 'POST', body: JSON.stringify(payload) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 409 && isNumberTakenBody(body)) throw new NumberTakenFailure(body);
    throw new Error(body.error || 'Could not log the arrival. Try again.');
  }
  upsertDeliveryIntoCache(body);
  notifyScheduleListeners();
  return getActiveWeekDeliveries();
}

/** The receiving branch confirming a transfer arrived (PATCH /:id/receive): the ticket, and the week as it now stands. */
export async function markTransferReceived(id: string): Promise<{ ticket: DeliveryRecord; list: DeliveryRecord[] }> {
  const res = await authFetch(`${API_URL}/api/deliveries/${encodeURIComponent(id)}/receive`, { method: 'PATCH', body: '{}' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not mark it received. Try again.');
  upsertDeliveryIntoCache(body);
  notifyScheduleListeners();
  return { ticket: body, list: getActiveWeekDeliveries() };
}

export async function updateDeliveryStatus(id: string, newStatus: string): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: newStatus })
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Couldn't update the stop (${res.status}).`);
  }

  const updated = await res.json();
  if (updated && updated.id) {
    upsertDeliveryIntoCache(updated);
    notifyScheduleListeners();
  }
  return getActiveWeekDeliveries();
}

// ── UPDATE DELIVERY ASSIGNMENT (drag-and-drop move on the dispatch board) ──
// Sends only truckId/deliveryType/date, the same reasoning as updateDeliveryStatus
// above — a dragged card shouldn't echo the board's cached copy of every other field.
/**
 * Persist a whole cell's stop order in one request.
 *
 * `updates` is [{ id, routeNumber }] covering every ticket in the cell, not
 * just the one that moved — dropping a card at the top renumbers everything
 * below it, and sending only the dragged ticket would leave two stops claiming
 * the same number.
 */
export async function reorderDeliveries(updates: { id: string; routeNumber: number }[]): Promise<DeliveryRecord[]> {
  if (!Array.isArray(updates) || !updates.length) return getActiveWeekDeliveries();

  const res = await authFetch(`${API_URL}/api/deliveries/order`, {
    method: 'PATCH',
    body: JSON.stringify({ updates })
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Couldn't save the new stop order (${res.status}).`);
  }

  const updated = await res.json();
  if (Array.isArray(updated)) {
    updated.forEach((d: DeliveryRecord) => d && d.id && upsertDeliveryIntoCache(d));
    notifyScheduleListeners();
  }
  return getActiveWeekDeliveries();
}

export async function updateDeliveryAssignment(id: string, { truckId, deliveryType, date, customerDropOff }: { truckId?: string | null; deliveryType?: string; date?: string | null; customerDropOff?: boolean }): Promise<DeliveryRecord[]> {
  const res = await authFetch(`${API_URL}/api/deliveries/${id}/assignment`, {
    method: 'PATCH',
    body: JSON.stringify({ truckId, deliveryType, date, customerDropOff })
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Couldn't move the stop (${res.status}).`);
  }

  const updated = await res.json();
  if (updated && updated.id) {
    upsertDeliveryIntoCache(updated);
    notifyScheduleListeners();
  }
  return getActiveWeekDeliveries();
}

