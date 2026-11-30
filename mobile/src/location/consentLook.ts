import type { StatusAnswer } from '../collector/core';

/**
 * One look at "what does this phone owe the person": the server's status (tracked? agreed to the current wording? may close the Always
 * card?), then whether collecting is running, then the phone's own permission level. Every outside thing is passed in so the rules can
 * be tested (consentLook.test.ts); useLocationConsent.ts only turns the answer into state.
 *
 * Three rules it keeps (2026-11-29 review):
 *  - the phone's permission is read even when the server can't be reached (it falls back to the last answer the server gave), so a
 *    person who set Always in Settings loses the card at once;
 *  - an answer that arrives after the session changed (`stale`) is thrown away, so a late reply can't put the consent screen over the
 *    sign-in screen;
 *  - starting the collector can fail; that is reported (`startError`) and never skips the permission check.
 */
export type Permission = 'always' | 'when-in-use' | 'denied' | 'unknown';
export type Known = { tracked: boolean; consented: boolean; canSkip: boolean };

export type LookDeps = {
  loadStatus: () => Promise<StatusAnswer>;
  whoAmI: () => Promise<string | null>;
  startCollecting: (userId: string) => Promise<unknown>;
  collectingOn: () => boolean;
  authorization: () => Promise<Permission>;
  /** True once the session this look began in is over (signed out, or a newer look began). */
  stale: () => boolean;
  /**
   * May this look raise iPhone's own location prompt? True once each time the app comes to the front. "Ask Next Time" leaves the
   * permission undetermined, so asking on every look (each minute) would put the system prompt up again and again.
   */
  mayAsk: () => boolean;
};

export type LookResult =
  | { kind: 'stale' }
  | {
    kind: 'done';
    /** What the server last said about this person (kept when it can't be reached); null when signed out or never heard. */
    known: Known | null;
    needsConsent: boolean;
    canSkip: boolean;
    /** null = leave what is shown as it is (the phone didn't answer). */
    denied: boolean | null;
    notAlways: boolean | null;
    /** Why collecting couldn't start ('' = fine). */
    startError: string;
  };

const NOTHING = { needsConsent: false, canSkip: false, denied: false as boolean | null, notAlways: false as boolean | null, startError: '' };

export async function look(deps: LookDeps, previous: Known | null): Promise<LookResult> {
  let known: Known | null = previous;
  let signedOut = false;
  try {
    const answer = await deps.loadStatus();
    if (deps.stale()) return { kind: 'stale' };
    if (answer.kind !== 'status') { signedOut = true; known = null; }
    else known = { tracked: answer.status.tracked, consented: answer.status.consented, canSkip: Boolean(answer.status.canSkipAlways) };
  } catch {
    if (deps.stale()) return { kind: 'stale' };
    // The server couldn't be reached: carry on with what it last said, so the phone's own permission is still looked at.
  }
  if (signedOut || !known) return { kind: 'done', known: null, ...NOTHING };

  const needsConsent = known.tracked && !known.consented;
  if (!known.tracked || !known.consented) return { kind: 'done', known, ...NOTHING, needsConsent, canSkip: known.canSkip };

  // Agreed: make sure the phone is collecting. Where location is already allowed that is silent; where it was never asked (or is
  // "Ask Next Time") it raises iPhone's prompt, at most once per time the app comes to the front. Where it was refused, asking is
  // pointless (iPhone answers at once), so the card just sends the person to Settings.
  const read = async (): Promise<Permission | null> => { try { return await deps.authorization(); } catch { return null; } };
  let level = await read();
  if (deps.stale()) return { kind: 'stale' };
  let startError = '';
  const canStart = level === 'always' || level === 'when-in-use' || ((level === 'unknown' || level === null) && deps.mayAsk());
  if (!deps.collectingOn() && canStart) {
    try {
      const me = await deps.whoAmI();
      if (deps.stale()) return { kind: 'stale' };
      if (me) await deps.startCollecting(me);
    } catch (e) {
      startError = (e as Error)?.message || 'Location sharing couldn’t start.';
    }
    if (deps.stale()) return { kind: 'stale' };
    // The person may just have answered iPhone's prompt: look again.
    const again = await read();
    if (deps.stale()) return { kind: 'stale' };
    if (again !== null) level = again;
  }
  return {
    kind: 'done', known, needsConsent, canSkip: known.canSkip, startError,
    denied: level === null ? null : level === 'denied',
    notAlways: level === null ? null : (level === 'when-in-use' || level === 'unknown')
  };
}
