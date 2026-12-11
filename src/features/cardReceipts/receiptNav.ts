/**
 * Previous / next inside an opened receipt (2026-12-10; claude.ai artifact **Receipt drawer — Previous / Next**,
 * https://claude.ai/artifact/WphVucYbn2Xj5qMn2sXrs6). The receipts it steps through are the ones on the screen's list
 * page, in that order; it never crosses a page and nothing wraps round. Every rule is here; the drawer only draws.
 */

export type Neighbours = {
  /** 1-based place in the list, for "3 of 12". */
  position: number;
  total: number;
  prevId: string | null;
  nextId: string | null;
};

/** Where `id` sits in `ids`. Null when it isn't there, or when there is nothing to move to (a list of one). */
export function neighboursOf(ids: readonly string[], id: string): Neighbours | null {
  const at = ids.indexOf(id);
  if (at < 0 || ids.length < 2) return null;
  return { position: at + 1, total: ids.length, prevId: at > 0 ? ids[at - 1] : null, nextId: at < ids.length - 1 ? ids[at + 1] : null };
}

type KeyLike = {
  key: string;
  ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean;
  defaultPrevented?: boolean; isComposing?: boolean;
  target?: EventTarget | { tagName?: string; isContentEditable?: boolean } | null;
};

/**
 * What a key press means: 1 = next receipt (↓ or J), -1 = previous (↑ or K), 0 = not ours. Never while typing in a box
 * (a comment, a reason, a search), with a modifier held, or when something else already took the key.
 */
export function stepFor(ev: KeyLike): -1 | 0 | 1 {
  if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return 0;
  const t = ev.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  const tag = (t?.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return 0;
  if (ev.key === 'ArrowDown' || ev.key === 'j' || ev.key === 'J') return 1;
  if (ev.key === 'ArrowUp' || ev.key === 'k' || ev.key === 'K') return -1;
  return 0;
}
