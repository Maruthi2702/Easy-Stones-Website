/**
 * A website customer's session, checked on every request (2026-12-04, from the
 * security review). Until now a customer's token was believed for its whole 10
 * hours: no look-up, so a customer deactivated under Account & Security, or
 * whose password was just reset, stayed signed in.
 *
 * The token carries `pv`, a short fingerprint of the password hash it was
 * issued against. A new password makes a new hash, so every older session ends —
 * the same effect staff get from `sessionVersion`, with no new column. A token
 * from before this existed has no `pv`; it is accepted (it can't be told apart
 * from a current one) and ends on its own within 10 hours.
 */
import crypto from 'crypto';

/** What the server looks up about a customer's sign-in. */
export interface CustomerSessionState {
  /** false only when someone switched the account off; missing counts as active. */
  isActive?: boolean | null;
  /** passwordStamp() of the stored hash ('' when there is none). */
  stamp: string;
}

/** A fingerprint of the stored password hash — not the hash, and not reversible. */
export function passwordStamp(hash: string | null | undefined): string {
  if (!hash) return '';
  return crypto.createHash('sha256').update(hash).digest('hex').slice(0, 16);
}

/** Why a customer's token no longer counts, or null when it does. */
export function customerSessionProblem(
  claims: { [key: string]: unknown } | null | undefined,
  state: CustomerSessionState | null | undefined
): string | null {
  if (!state) return 'This account no longer exists. Please sign in again.';
  if (state.isActive === false) return 'This account has been deactivated. Contact Easy Stones for help.';
  if (typeof claims?.pv === 'string' && claims.pv !== state.stamp) return 'Your password was changed. Please sign in again.';
  return null;
}
