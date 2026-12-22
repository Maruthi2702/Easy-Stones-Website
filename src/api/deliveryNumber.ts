/**
 * The Delivery Schedule's "already on the schedule" answers, on the client: the as-you-type
 * lookup, the 409 a save gets (thrown as a NumberTakenFailure so a form can show the buttons,
 * not only the words), and the one-tap "Move it to this day". The rule is
 * src/utils/deliveryNumber.ts; the server's answers are src/services/deliveryNumberCheck.ts.
 */
import { API_URL } from '../config/api';
import { authFetch } from './authFetch';

/** What the server says about the ticket that already holds the number. */
export type NumberTaken = {
  code: 'number_taken';
  error: string;
  number?: string;
  location?: string;
  status?: string;
  deliveryType?: string;
  /** False when the ticket is another branch's: only its branch and status are shown. */
  canOpen: boolean;
  canMove: boolean;
  existingId?: string;
  transferDestination?: string;
  date?: string;
  expectedArrivalDate?: string;
  truckId?: string;
  customerDropOff?: boolean;
  createdBy?: string;
  moveVia?: 'assignment' | 'receiving' | '';
};

export type RelatedNumber = { id?: string; number: string; location: string; date?: string; status: string; canOpen: boolean };
export type NumberCheck = { number: string; twin: NumberTaken | null; related: RelatedNumber[] };

/** A save the server refused because its number is already on the schedule. `message` is the words. */
export class NumberTakenFailure extends Error {
  taken: NumberTaken;
  constructor(taken: NumberTaken) {
    super(taken.error);
    this.name = 'NumberTakenFailure';
    this.taken = taken;
  }
}

export const isNumberTakenBody = (body: unknown): body is NumberTaken =>
  Boolean(body) && typeof body === 'object' && (body as { code?: unknown }).code === 'number_taken';

/** Is this number on the schedule already? Never throws: a failed lookup says nothing (the save checks again). */
export async function checkDeliveryNumber(
  { number, deliveryType, excludeId }: { number: string; deliveryType: string; excludeId?: string },
  signal?: AbortSignal
): Promise<NumberCheck | null> {
  try {
    const params = new URLSearchParams({ number, deliveryType });
    if (excludeId) params.set('excludeId', excludeId);
    const res = await authFetch(`${API_URL}/api/deliveries/number-check?${params}`, { signal });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
