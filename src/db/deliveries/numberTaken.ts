/**
 * "That number is already on the schedule", raised by the database's unique index
 * (drizzle/0058: one live ticket per number) when two saves race past the route's own check.
 * The routes turn it into the same 409 the check gives (src/services/deliveryNumberCheck.ts).
 */
export class NumberTakenError extends Error {
  constructor() {
    super('That number is already on the delivery schedule.');
    this.name = 'NumberTakenError';
  }
}

const INDEXES = ['deliveries_live_number_key', 'deliveries_live_invoice_key'];

type PgError = { code?: string; constraint?: string; constraint_name?: string; cause?: unknown };

/** Is this a Postgres unique violation on one of the live-number indexes (drizzle may wrap the driver's error)? */
export function isNumberTaken(err: unknown): boolean {
  for (let e = err as PgError | undefined, depth = 0; e && depth < 4; e = e.cause as PgError | undefined, depth++) {
    if (e.code === '23505') {
      const name = e.constraint || e.constraint_name || '';
      if (INDEXES.includes(name)) return true;
    }
  }
  return false;
}

/** Runs a write; an index refusal becomes a NumberTakenError, anything else passes through. */
export async function guardNumber<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isNumberTaken(err)) throw new NumberTakenError();
    throw err;
  }
}
