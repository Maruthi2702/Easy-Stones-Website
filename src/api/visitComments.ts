import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL } from '../config/api';
import { authFetch } from './authFetch';
import { newVisitId } from '../utils/visitForm';
import type { CommentCounts, VisitComment } from '../utils/visitComments';

/*
 * Comments on a visit (src/utils/visitComments.ts has the rules; the server decides who may do what and sends each comment with
 * `canEdit` / `canDelete`, so this only asks and shows). One thread is read per opened visit; the lists' counts come from one call
 * for all their visits, like where-logged. When someone posts, edits or deletes here, every place that shows that visit — the
 * thread in another screen, the count on its row — is told through a window event, so they agree without a reload. Someone
 * else's comment appears the next time the thread is opened or the tab comes back into view.
 */
const CHANGED = 'visit-comments:changed';
const announce = (visitId: string) => window.dispatchEvent(new CustomEvent(CHANGED, { detail: { visitId } }));

export type CommentResult = { ok: true; comment: VisitComment } | { ok: false; message: string };
export type ThreadState = { status: 'idle' | 'loading' | 'ready' | 'error'; comments: VisitComment[]; canComment: boolean; as: { name: string; role: string } | null };

/*
 * Threads already read are kept for the session, so coming back to a tab (Dashboard ↔ Customers, a profile's tabs) shows them at once
 * and refreshes quietly behind them instead of blinking to "Loading comments…". Dropped at sign-out with the other session data.
 */
const threads = new Map<string, ThreadState>();
export const clearVisitComments = () => { threads.clear(); counts.clear(); countsAskedAt.clear(); };

const EMPTY: ThreadState = { status: 'idle', comments: [], canComment: false, as: null };
const threadUrl = (customerId: string, visitId: string) => `${API_URL}/api/customers/${customerId}/visits/${visitId}/comments`;

async function answer(res: Response, fallback: string): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  let data: Record<string, unknown> = {};
  try { data = await res.json(); } catch { /* no body */ }
  if (res.ok) return { ok: true, data };
  return { ok: false, message: typeof data.message === 'string' && data.message ? data.message : fallback };
}

/**
 * One visit's thread. `enabled` false does nothing (a closed row asks for nothing). `post` takes the comment's own id (the
 * composer keeps one per draft) so a retry after a lost answer can't add it twice.
 */
export function useVisitComments(customerId: string, visitId: string, enabled = true) {
  const key = `${customerId}/${visitId}`;
  const [state, setStateRaw] = useState<ThreadState>(() => threads.get(key) ?? EMPTY);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // Every change goes to the screen and to what is kept for the next time this thread is opened.
  const setState = useCallback((next: ThreadState | ((s: ThreadState) => ThreadState)) => {
    setStateRaw((s) => {
      const value = typeof next === 'function' ? next(s) : next;
      if (value.status === 'ready') threads.set(key, value);
      return value;
    });
  }, [key]);

  const load = useCallback(async (quiet = false) => {
    if (!customerId || !visitId) return;
    if (!quiet) setState((s) => (s.status === 'ready' ? s : { ...s, status: 'loading' }));
    try {
      const res = await authFetch(threadUrl(customerId, visitId));
      const got = await answer(res, 'Could not load the comments.');
      if (!alive.current) return;
      if (!got.ok) { setState((s) => (s.status === 'ready' ? s : { ...EMPTY, status: 'error' })); return; }
      setState({ status: 'ready', comments: (got.data.comments as VisitComment[]) || [], canComment: got.data.canComment === true, as: (got.data.as as ThreadState['as']) || null });
    } catch {
      if (alive.current) setState((s) => (s.status === 'ready' ? s : { ...EMPTY, status: 'error' }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    const again = () => { if (document.visibilityState !== 'hidden') void load(true); };
    const changed = (e: Event) => { if ((e as CustomEvent).detail?.visitId === visitId) void load(true); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener(CHANGED, changed);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener(CHANGED, changed); };
  }, [enabled, load, visitId]);

  const post = useCallback(async (text: string, id: string = newVisitId()): Promise<CommentResult> => {
    try {
      const got = await answer(await authFetch(threadUrl(customerId, visitId), { method: 'POST', body: JSON.stringify({ _id: id, text }) }), 'Could not post the comment.');
      if (!got.ok) return got;
      const comment = got.data.comment as VisitComment;
      if (alive.current) setState((s) => (s.comments.some((c) => c.id === comment.id) ? s : { ...s, comments: [...s.comments, comment] }));
      announce(visitId);
      return { ok: true, comment };
    } catch { return { ok: false, message: 'Couldn’t post. Your words are still here. Try again.' }; }
  }, [customerId, visitId]);

  const edit = useCallback(async (id: string, text: string): Promise<CommentResult> => {
    try {
      const got = await answer(await authFetch(`${threadUrl(customerId, visitId)}/${id}`, { method: 'PATCH', body: JSON.stringify({ text }) }), 'Could not save the comment.');
      if (!got.ok) return got;
      const comment = got.data.comment as VisitComment;
      if (alive.current) setState((s) => ({ ...s, comments: s.comments.map((c) => (c.id === id ? comment : c)) }));
      announce(visitId);
      return { ok: true, comment };
    } catch { return { ok: false, message: 'Couldn’t save. Try again.' }; }
  }, [customerId, visitId]);

  const remove = useCallback(async (id: string): Promise<{ ok: true } | { ok: false; message: string }> => {
    try {
      const got = await answer(await authFetch(`${threadUrl(customerId, visitId)}/${id}`, { method: 'DELETE' }), 'Could not delete the comment.');
      if (!got.ok) return got;
      if (alive.current) setState((s) => ({ ...s, comments: s.comments.filter((c) => c.id !== id) }));
      announce(visitId);
      return { ok: true };
    } catch { return { ok: false, message: 'Couldn’t delete. Try again.' }; }
  }, [customerId, visitId]);

  return { ...state, reload: load, post, edit, remove };
}

/* ─── counts for lists ─── */
const counts = new Map<string, number>();
const countsAskedAt = new Map<string, number>();
const COUNTS_FRESH_MS = 60_000;
const CHUNK = 500;

async function askCounts(visitIds: string[]): Promise<CommentCounts> {
  try {
    const res = await authFetch(`${API_URL}/api/customers/visit-comments/counts`, { method: 'POST', body: JSON.stringify({ visitIds }) });
    return res.ok ? ((await res.json()).counts as CommentCounts) || {} : {};
  } catch { return {}; }
}

/**
 * How many comments each of these visits has, by visit id (a visit with none, or one the viewer can't see, is absent). Asked for
 * once per id per screen, in calls of 500, and again for a visit whose comments just changed here.
 */
export function useVisitCommentCounts(visitIds: string[], enabled = true): CommentCounts {
  const [, bump] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = visitIds.join(',');

  const fetchIds = useCallback(async (ids: string[]) => {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      const got = await askCounts(part);
      if (!mounted.current) return;
      part.forEach((id) => { if (got[id]) counts.set(id, got[id]); else counts.delete(id); });
      bump((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const now = Date.now();
    const todo = visitIds.filter((id) => id && now - (countsAskedAt.get(id) ?? 0) > COUNTS_FRESH_MS);
    if (todo.length) { todo.forEach((id) => countsAskedAt.set(id, now)); void fetchIds(todo); }
    return undefined;
    // `key` stands for the list of ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const changed = (e: Event) => {
      const id = (e as CustomEvent).detail?.visitId;
      if (id && visitIds.includes(id)) void fetchIds([id]);
    };
    window.addEventListener(CHANGED, changed);
    return () => window.removeEventListener(CHANGED, changed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, fetchIds]);

  return Object.fromEntries(visitIds.filter((id) => counts.has(id)).map((id) => [id, counts.get(id) as number]));
}

/** Test hook: forget what was found. */
export const clearVisitCommentCounts = () => { counts.clear(); countsAskedAt.clear(); };
