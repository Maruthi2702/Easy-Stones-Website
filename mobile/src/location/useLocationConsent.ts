import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as api from '../collector/api';
import { authorization } from '../collector/device';
import { collectorState, startCollecting } from '../collector/nativeCollector';
import { answerLocateRequests } from '../locate/answerNow';
import { look as lookAtPhone, type Known } from './consentLook';

const LOOK_EVERY_MS = 60 * 1000;

/**
 * What the phone itself decides about location tracking, with no page: does this person have to agree (tracked, no agreement on
 * the server for the current wording), is collecting switched on once they have, and has the phone's location permission been
 * turned off. Looks when it starts, every minute and whenever the app comes to the front. The website draws nothing of this in the
 * app (`phoneOwns` in useLocationCollector); the rules (window, who is tracked) stay the server's. The look itself is
 * `consentLook.ts` (tested); this turns its answer into state and drops an answer that belongs to a session that has ended.
 */
export function useLocationConsent(active: boolean) {
  const [needsConsent, setNeedsConsent] = useState(false);
  const [denied, setDenied] = useState(false);
  // Tracked and agreed, but not on Always (Don't Allow, "While Using", or "Ask Next Time" after Allow Once; `denied` is shown as the same card): iOS asks for Always once and never
  // again, so the card sends them to Settings. Only a role with "Can skip the Always prompt" may close it: Later / ✕ hides it until
  // the app next comes to the front.
  const [notAlways, setNotAlways] = useState(false);
  const [later, setLater] = useState(false);
  // Only a role with the "Can skip the Always prompt" switch may close the card (✕ / Later); the server says so in /status.
  const [canSkip, setCanSkip] = useState(false);
  // Collecting could not start (not a refused permission): shown, so a fault is never silent.
  const [startError, setStartError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const looking = useRef(false);
  // Which sign-in a look belongs to: bumped whenever `active` changes, so a late answer from an earlier one is thrown away.
  const session = useRef(0);
  // What the server last said about this person, used when it can't be reached.
  const known = useRef<Known | null>(null);
  // Whether iPhone's own prompt may be raised by the next look: once per time the app comes to the front (see LookDeps.mayAsk).
  const mayAsk = useRef(true);

  const look = useCallback(async () => {
    if (looking.current) return;
    looking.current = true;
    const mine = session.current;
    const stale = () => session.current !== mine;
    try {
      const r = await lookAtPhone({
        loadStatus: api.loadStatus, whoAmI: api.whoAmI, startCollecting, collectingOn: () => collectorState().enabled, authorization, stale,
        mayAsk: () => { const yes = mayAsk.current; mayAsk.current = false; return yes; }
      }, known.current);
      if (r.kind === 'stale' || stale()) return;
      known.current = r.known;
      setNeedsConsent(r.needsConsent);
      setCanSkip(r.canSkip);
      setStartError(r.startError);
      if (r.denied !== null) setDenied(r.denied);
      if (r.notAlways !== null) setNotAlways(r.notAlways);
    } catch { /* no signal: look again later */ }
    finally { if (session.current === mine) looking.current = false; }
  }, []);

  useEffect(() => {
    session.current += 1;
    looking.current = false;
    mayAsk.current = true;
    if (!active) {
      known.current = null;
      setNeedsConsent(false); setDenied(false); setNotAlways(false); setCanSkip(false); setStartError('');
      return undefined;
    }
    void look();
    const timer = setInterval(() => { void look(); }, LOOK_EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') { setLater(false); mayAsk.current = true; void look(); } });
    return () => { clearInterval(timer); sub.remove(); };
  }, [active, look]);

  /** Allow: saved on the server first, then collecting starts (and the phone asks for location). */
  const allow = useCallback(async () => {
    const mine = session.current;
    setSaving(true); setError('');
    try {
      await api.recordConsent();
      const me = await api.whoAmI();
      if (me) await startCollecting(me);
      if (session.current !== mine) return;
      setNeedsConsent(false);
      await look();
    } catch (e) { if (session.current === mine) setError((e as Error).message); }
    finally { setSaving(false); }
  }, [look]);

  return {
    needsConsent, denied, askAlways: (notAlways || denied) && !(canSkip && later), canDismissAlways: canSkip, dismissAlways: () => setLater(true),
    startError, saving, error, allow
  };
}
