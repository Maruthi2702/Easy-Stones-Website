import { useCallback, useEffect, useRef, useState } from 'react';
import { postTurn } from './assistantApi';
import {
  addEntry, lease, markReady, markRetry, nextToSend, readOutbox, readyEntries, removeEntry, turnFor, writeOutbox
} from './easyOutbox';
import type { OutboxEntry } from './easyOutbox';
import type { SpokenVisit } from '../../utils/assistantVisit';

/** How often the outbox is tried while the page is open and showing. */
export const SYNC_EVERY_MS = 60_000;

/**
 * The outbox on this phone (easyOutbox.ts), kept in step with storage and sent ONE entry at a time when the signal is back: when this
 * hook mounts, when the browser says it is online, and every minute while the page is showing. Sending only fills a card (`ready`); the
 * rep's own Save makes the visit. Each step is written to storage before the next, so a phone closed mid-send loses nothing.
 */
export function useEasyOutbox(userId: string | null, now: () => number = Date.now) {
  const [entries, setEntries] = useState<OutboxEntry[]>(() => readOutbox(userId));
  const busy = useRef(false);
  const userRef = useRef(userId);
  userRef.current = userId;

  /** Reads storage, applies a change, writes it back: the one way the outbox changes, so two tabs never lose each other's entries. */
  const change = useCallback((fn: (list: OutboxEntry[]) => OutboxEntry[]): OutboxEntry[] => {
    const list = fn(readOutbox(userRef.current));
    writeOutbox(userRef.current, list);
    setEntries(list);
    return list;
  }, []);

  useEffect(() => { setEntries(readOutbox(userId)); }, [userId]);

  const syncOnce = useCallback(async (ignoreWait = false): Promise<boolean> => {
    if (busy.current || !userRef.current) return false;
    const entry = nextToSend(readOutbox(userRef.current), now(), ignoreWait);
    if (!entry) return false;
    busy.current = true;
    try {
      change((list) => lease(list, entry.id, now()));
      const result = await postTurn(turnFor(entry));
      if (result.ok) {
        const draft: SpokenVisit = { ...result.draft, ...(entry.typeName ? { visitType: entry.typeName } : {}) };
        change((list) => markReady(list, entry.id, draft));
      } else if (result.reason === 'network') {
        change((list) => markRetry(list, entry.id, now()));
      } else {
        // The server couldn't sort the words: the card opens with them in Notes, so nothing the rep said is lost.
        const base = entry.draft ?? { customerQuery: '', cityHint: '', visitType: '', visitDate: '', notes: '', outcome: '', followUp: '', followUpDate: '' };
        change((list) => markReady(list, entry.id, { ...base, visitType: entry.typeName || base.visitType, notes: base.notes || entry.said.join('\n') }));
      }
      return true;
    } finally {
      busy.current = false;
    }
  }, [change, now]);

  /** Sends every entry that is due, one after another. `signalBack`: the signal is back, so the waits between tries don't apply — but each
   *  entry is still tried once per call, so a server that keeps answering "no signal" can't loop. */
  const syncAll = useCallback(async (signalBack = false) => {
    const tried = new Set<string>();
    try {
      for (;;) {
        const next = nextToSend(readOutbox(userRef.current), now(), signalBack);
        if (!next || tried.has(next.id)) return;
        tried.add(next.id);
        if (!(await syncOnce(signalBack))) return;
      }
    } finally {
      // Storage is the truth: another screen (or tab) may have sent an entry meanwhile, so this one shows what is stored.
      setEntries(readOutbox(userRef.current));
    }
  }, [syncOnce, now]);

  useEffect(() => {
    if (!userId) return undefined;
    void syncAll(true);
    const online = () => { void syncAll(true); };
    window.addEventListener('online', online);
    const timer = setInterval(() => { if (!document.hidden) void syncAll(); }, SYNC_EVERY_MS);
    return () => { window.removeEventListener('online', online); clearInterval(timer); };
  }, [userId, syncAll]);

  const keep = useCallback((entry: OutboxEntry): boolean => {
    let ok = false;
    change((list) => { const r = addEntry(list, entry); ok = r.ok; return r.list; });
    if (ok) void syncAll();
    return ok;
  }, [change, syncAll]);
  const remove = useCallback((id: string) => { change((list) => removeEntry(list, id)); }, [change]);

  return { entries, ready: readyEntries(entries), keep, remove, syncAll };
}
