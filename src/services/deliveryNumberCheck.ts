/**
 * The "one live ticket per number" check, as the Delivery routes ask it (rule: src/utils/deliveryNumber.ts).
 *
 * The routes call `numberRefusal` before a write that makes a ticket take a number; the
 * database's unique index is the backstop for two saves at once, and `answerNumberTaken`
 * turns its refusal into the same 409. `lookupNumber` is also what the form's
 * as-you-type check asks (GET /api/deliveries/number-check).
 */
import { findLiveByNumber } from '../db/deliveries/index.ts';
import type { Loose } from '../types/records.ts';
import {
  needsNumberCheck, numberKey, numberSpaceOf, relatedNumber, sameNumber, searchTokenOf, takenMessage, ticketNumberText,
  type NumberSpace
} from '../utils/deliveryNumber.ts';
import { canManageShipment, isReceivingTransfer } from '../utils/transferAccess.ts';

type User = { assignedLocations?: string[] } | null | undefined;

/** The delivery schedule's own read rule (scopeDeliveryQueryToLocations): your branches, both ends of a transfer, and tickets with no branch. */
export function canSeeTicket(user: User, t: Loose): boolean {
  const mine = user?.assignedLocations || [];
  if (mine.includes('*')) return true;
  if (!t.location || t.location === '*' || mine.includes(t.location)) return true;
  return t.deliveryType === 'transfer' && Boolean(t.transferDestination) && mine.includes(t.transferDestination);
}

/** How a ticket could be moved to another day by this person, or '' when it can't: its sender's board move, or a receiver's expected date. */
export function moveVia(user: User, t: Loose): 'assignment' | 'receiving' | '' {
  if (t.status === 'completed' || t.pod?.verified || t.receivedAt) return '';
  if (canManageShipment(user, t)) return 'assignment';
  return isReceivingTransfer(user, t) ? 'receiving' : '';
}

/** Who put it on the schedule, as far as we know. */
const createdByOf = (t: Loose): string => t.createdByName || t.arrivalLogged?.byName || '';

export async function lookupNumber(
  { space, key, excludeId }: { space: NumberSpace; key: string; excludeId?: string }
): Promise<{ twin: Loose | null; related: Loose[] }> {
  if (!key) return { twin: null, related: [] };
  const tickets = await findLiveByNumber({ transfer: space === 'transfer', token: searchTokenOf(key), excludeId });
  return {
    twin: tickets.find(t => sameNumber(t, key, space, excludeId)) || null,
    related: tickets.filter(t => relatedNumber(t, key, space, excludeId)).slice(0, 6)
  };
}

/** What the 409 and the form's banner carry. Another branch's ticket shows only its branch and status. */
export function numberTakenBody(twin: Loose, user: User): Loose {
  const canSee = canSeeTicket(user, twin);
  const number = ticketNumberText(twin);
  const base = {
    code: 'number_taken',
    error: takenMessage(twin, { number, canSee }),
    number,
    location: twin.location || '',
    status: twin.status,
    deliveryType: twin.deliveryType || 'jobsite',
    canOpen: canSee,
    canMove: false as boolean
  };
  if (!canSee) return base;
  const via = moveVia(user, twin);
  return {
    ...base,
    existingId: twin.id,
    transferDestination: twin.transferDestination || '',
    date: twin.date || '',
    expectedArrivalDate: twin.expectedArrivalDate || '',
    truckId: twin.truckId || '',
    customerDropOff: Boolean(twin.customerDropOff),
    createdBy: createdByOf(twin),
    canMove: via !== '',
    moveVia: via
  };
}

/** A less detailed line for a "related number" hint (never blocks). */
export function relatedSummary(t: Loose, user: User): Loose {
  const canSee = canSeeTicket(user, t);
  return canSee
    ? { id: t.id, number: ticketNumberText(t), location: t.location || '', date: t.date || '', status: t.status, canOpen: true }
    : { number: ticketNumberText(t), location: t.location || '', status: t.status, canOpen: false };
}

/**
 * Does a write that gives `stored` (nothing, for a new ticket) these `change`s take a number someone
 * else holds? Answers the 409 body, or null when it's fine. An ordinary edit is never questioned.
 */
export async function numberRefusal(
  user: User, stored: Loose | null | undefined, change: Loose, excludeId?: string
): Promise<Loose | null> {
  const need = needsNumberCheck(stored, change);
  if (!need) return null;
  const { twin } = await lookupNumber({ space: need.space, key: need.key, excludeId });
  return twin ? numberTakenBody(twin, user) : null;
}

/** The index refused a save that raced the check: answer as the check would (or plainly, if the other ticket is already gone). */
export async function answerNumberTaken(user: User, stored: Loose | null | undefined, change: Loose, excludeId?: string): Promise<Loose> {
  const need = needsNumberCheck(stored, change);
  const found = need ? await lookupNumber({ space: need.space, key: need.key, excludeId }).catch(() => null) : null;
  return found?.twin
    ? numberTakenBody(found.twin, user)
    : { code: 'number_taken', error: 'That number was just put on the schedule by someone else. Refresh and try again.', canOpen: false, canMove: false };
}

/** The body of GET /number-check: the number typed, by the form that is typing it. */
export async function checkTypedNumber(
  user: User, { number, deliveryType, excludeId }: { number: unknown; deliveryType: unknown; excludeId?: string }
): Promise<Loose> {
  const key = numberKey(number);
  const space = numberSpaceOf(deliveryType);
  if (!key) return { number: String(number ?? '').trim(), twin: null, related: [] };
  const { twin, related } = await lookupNumber({ space, key, excludeId });
  return {
    number: String(number).trim(),
    twin: twin ? numberTakenBody(twin, user) : null,
    related: related.map(t => relatedSummary(t, user))
  };
}
