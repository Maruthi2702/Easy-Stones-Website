import type { Loose } from '../types/records.ts';
import { inTeam } from './teamScope.ts';

/**
 * Comments on a visit (2026-12-16, claude.ai artifact "Visit comments — named thread instead of Manager / HQ comment",
 * https://claude.ai/artifact/Wxz43p6rjqfYhPZJd6eiMV). They replace the visit's two fixed boxes, Manager comment and
 * Headquarters comment: a thread where every comment says who wrote it, in what role and when.
 *
 * Every rule is here and shared by the server and the screens — never re-implement one:
 *
 *   who may READ     anyone who can see the visit (the Visits view scope, teamScope.ts) — no switch of its own
 *   who may WRITE    the same people holding `comment_on_visits` (Users & Roles → Visits → Comment)
 *   who may EDIT     the author, on their own comment only (it then says "edited")
 *   who may DELETE   the author, or anyone who may delete any visit (`delete_all_visits`); a deleted comment is hidden
 *                    but kept with who removed it
 *   what is stamped  the author's name and "Branch · Role" AS THEY WERE when they wrote it, so a later promotion or
 *                    rename doesn't rewrite history
 *
 * The comments that were typed into the old two boxes have no author, so each became the first comment on its visit,
 * written by "Manager" / "Headquarters" with the role chip "Earlier comment · name not recorded" (`legacy` says which box).
 */
export const COMMENT_ON_VISITS = 'comment_on_visits';
/** A comment's longest text, in characters. */
export const MAX_COMMENT_CHARS = 2000;
/** A thread with more comments than this opens folded: the latest few and the box, earlier ones behind "Show N earlier comments". */
export const COMMENTS_SHOWN_FOLDED = 2;

export type LegacyBox = '' | 'manager' | 'headquarters';

/** A comment as the server sends it: the stored fields plus what THIS viewer may do with it. */
export type VisitComment = {
  id: string;
  visitId: string;
  authorId: string;
  authorName: string;
  /** "Seattle · Manager", or "Earlier comment · name not recorded" for a migrated one. */
  authorRole: string;
  text: string;
  /** ISO instant. A migrated comment has none worth showing — check `legacy`. */
  createdAt: string;
  editedAt: string | null;
  legacy: LegacyBox;
  canEdit: boolean;
  canDelete: boolean;
};

export const LEGACY_AUTHOR: Record<Exclude<LegacyBox, ''>, string> = { manager: 'Manager', headquarters: 'Headquarters' };
export const LEGACY_ROLE_CHIP = 'Earlier comment · name not recorded';

const permsOf = (user: Loose | null | undefined): string[] => (Array.isArray(user?.permissions) ? user.permissions : []);
const idOf = (user: Loose | null | undefined) => String(user?.id ?? user?._id ?? '');

/** The text a comment may save: trimmed, line breaks as \n, not empty, not over the limit. */
export function cleanCommentText(raw: unknown): { ok: true; text: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') return { ok: false, message: 'Write a comment first.' };
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (!text) return { ok: false, message: 'Write a comment first.' };
  if (text.length > MAX_COMMENT_CHARS) return { ok: false, message: `A comment can be at most ${MAX_COMMENT_CHARS.toLocaleString('en-US')} characters.` };
  return { ok: true, text };
}

/** "Seattle · Manager" — whatever of the two is known. */
export const roleStamp = (location: unknown, roleLabel: unknown) =>
  [String(location ?? '').trim(), String(roleLabel ?? '').trim()].filter(Boolean).join(' · ');

/** Whether the viewer can see this visit at all: `visible` is teamScope's visiblePeople (ALL_PEOPLE or a Set of user ids). */
export const canSeeVisitComments = (visible: string | ReadonlySet<string> | null | undefined, visit: Loose | null | undefined) =>
  Boolean(visit) && inTeam(visible as '*' | ReadonlySet<string> | null | undefined, visit?.createdBy);

/** Whether `viewer` ({ id, permissions }) may add a comment to `visit`: sees it and holds the switch. */
export const canCommentOnVisit = (viewer: Loose | null | undefined, visible: string | ReadonlySet<string> | null | undefined, visit: Loose | null | undefined) =>
  permsOf(viewer).includes(COMMENT_ON_VISITS) && canSeeVisitComments(visible, visit);

/** Only the author edits a comment, and a migrated one has no author. */
export const canEditComment = (viewer: Loose | null | undefined, comment: Loose | null | undefined) =>
  Boolean(comment) && !comment?.removedAt && !comment?.legacy && Boolean(idOf(viewer)) && String(comment?.authorId ?? '') === idOf(viewer);

/** The author, or anyone who may delete any visit. */
export const canDeleteComment = (viewer: Loose | null | undefined, comment: Loose | null | undefined) =>
  Boolean(comment) && !comment?.removedAt &&
  (permsOf(viewer).includes('delete_all_visits') || (Boolean(idOf(viewer)) && String(comment?.authorId ?? '') === idOf(viewer)));

/**
 * What a folded thread shows: with more than COMMENTS_SHOWN_FOLDED comments the latest ones are `shown` and the
 * rest `hidden` behind "Show N earlier comments"; `expanded` (or a short thread) shows them all. Oldest first.
 */
export function foldComments<T>(comments: readonly T[], expanded: boolean, shown = COMMENTS_SHOWN_FOLDED): { hidden: T[]; shown: T[] } {
  if (expanded || comments.length <= shown) return { hidden: [], shown: [...comments] };
  return { hidden: comments.slice(0, comments.length - shown), shown: comments.slice(-shown) };
}

/** "Show 2 earlier comments" / "Show 1 earlier comment". */
export const earlierLabel = (n: number) => `Show ${n} earlier comment${n === 1 ? '' : 's'}`;

/** "Comments · 4" for a header; no count when there are none. */
export const commentsHeading = (n: number) => (n > 0 ? `Comments · ${n}` : 'Comments');

/** Up to two letters for an avatar: first and last word's initials. */
export function initialsOf(name: unknown): string {
  const words = String(name ?? '').replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = words[0][0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/**
 * One old Manager / Headquarters box turned into a comment's fields, or null when the box was empty.
 * The migration (drizzle/0052) does the same in SQL; this is for a cached old app that still sends the boxes.
 */
export const legacyCommentFields = (box: Exclude<LegacyBox, ''>, text: unknown) => {
  const t = String(text ?? '').trim();
  return t ? { legacy: box, authorName: LEGACY_AUTHOR[box], authorRole: LEGACY_ROLE_CHIP, text: t } : null;
};

/** Counts by visit id, as the list screens read them. */
export type CommentCounts = Record<string, number>;

/**
 * "Dec 15 · 1:22 PM" for a comment's time (the year too when it isn't this year), on the viewer's own clock. A migrated comment has no
 * real time, so it gets ''. `edited` appends " · edited".
 */
export function commentTimeLabel(c: { createdAt: string; editedAt?: string | null; legacy?: string }, now: Date = new Date()): string {
  if (c.legacy) return '';
  const at = new Date(c.createdAt);
  if (Number.isNaN(at.getTime())) return '';
  const date = at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${date} · ${time}${c.editedAt ? ' · edited' : ''}`;
}
