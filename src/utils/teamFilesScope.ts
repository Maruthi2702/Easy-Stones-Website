import type { Loose } from '../types/records.ts';
import { canViewTeamFiles, canManageTeamFiles, canManageLocalTeamFiles } from './teamFilesAccess.ts';

/**
 * Team Files by place (2026-11-28; the owner's calls: a person changes files only in their own location's folder, and
 * sees only their own location's folder plus Nation Wide). Only a TOP-LEVEL folder carries a place; everything inside it
 * inherits it, so moving a folder never has to re-stamp its files.
 *
 *   ''                  a general folder (every folder that existed before this): everyone with View reads it, only Manage changes it
 *   'nationwide'        "Nation Wide": everyone with View reads it, only Manage changes it
 *   'location:Seattle'  one location's folder: read by people assigned to Seattle (and by all-locations logins),
 *                       changed by people assigned to Seattle with Manage own location, and by everyone with Manage
 *
 * Manage (`manage_team_files`) is "all of Team Files" and changes every folder; Manage own location
 * (`manage_local_team_files`) changes only the folders of the locations a person is assigned to. Files sitting loose at
 * the very top (no folder) are general. A built-in top-level folder (one with a place) can't be renamed, moved or deleted.
 * Shared by the server (src/routes/teamFiles.ts) and the page; the server decides, the page only mirrors it.
 */

export const NATION_WIDE = 'nationwide';
export const NATION_WIDE_NAME = 'Nation Wide';
const LOCATION_PREFIX = 'location:';

export type Place = { kind: 'general' } | { kind: 'nationwide' } | { kind: 'location'; location: string };
export type ScopedFolder = { _id: string; name: string; parentId?: string | null; scope?: string };

const key = (s: unknown) => String(s ?? '').trim().toLowerCase();

export const locationScope = (location: string) => `${LOCATION_PREFIX}${String(location).trim()}`;

export function parsePlace(scope: unknown): Place {
  const s = String(scope ?? '').trim();
  if (s === NATION_WIDE) return { kind: 'nationwide' };
  if (s.startsWith(LOCATION_PREFIX) && s.length > LOCATION_PREFIX.length) return { kind: 'location', location: s.slice(LOCATION_PREFIX.length).trim() };
  return { kind: 'general' };
}

/** Whether this folder is one of the built-in places (Nation Wide, a location's), which nobody renames, moves or deletes. */
export const isPlaceRoot = (folder: Pick<ScopedFolder, 'scope'> | null | undefined) => parsePlace(folder?.scope).kind !== 'general';

export type Viewer = { all: boolean; locations: Set<string> };

/** Where a login belongs: every location for an all-locations ('*') login, otherwise the ones assigned (and the home one). */
export function viewerOf(user: Loose | null | undefined): Viewer {
  const assigned: string[] = Array.isArray(user?.assignedLocations) ? user!.assignedLocations.map(String) : [];
  const home = typeof user?.location === 'string' ? [user.location] : [];
  const all = assigned.includes('*');
  return { all, locations: new Set([...assigned, ...home].filter((l) => l && l !== '*').map(key)) };
}

const inPlace = (place: Place, viewer: Viewer) => place.kind !== 'location' || viewer.all || viewer.locations.has(key(place.location));

/** Whether a login's own location is this one (for "your location" marks and ordering; an all-locations login owns none). */
export const isMine = (scope: unknown, viewer: Viewer) => {
  const place = parsePlace(scope);
  return place.kind === 'location' && viewer.locations.has(key(place.location));
};

/** The top-level folder a folder (or an item's parent) sits under; null at the very top, or when a folder is gone. */
export function rootFolderOf<F extends ScopedFolder>(folderId: string | null | undefined, folders: readonly F[]): F | null {
  if (!folderId) return null;
  const byId = new Map(folders.map((f) => [String(f._id), f]));
  const seen = new Set<string>();
  let at = byId.get(String(folderId));
  while (at && at.parentId) {
    if (seen.has(String(at._id))) return null; // a loop in old data
    seen.add(String(at._id));
    at = byId.get(String(at.parentId));
  }
  return at ?? null;
}

/** The place of the folder an item sits in (null folder = the top = general). */
export const placeOfFolder = (folderId: string | null | undefined, folders: readonly ScopedFolder[]): Place =>
  parsePlace(rootFolderOf(folderId, folders)?.scope);

/** Reading: needs View, and the folder's place must be one the login belongs to (general and Nation Wide: everyone). */
export function canReadIn(user: Loose | null | undefined, folderId: string | null | undefined, folders: readonly ScopedFolder[]): boolean {
  if (!canViewTeamFiles(user)) return false;
  if (folderId && !rootFolderOf(folderId, folders)) return false; // a folder that isn't there
  return inPlace(placeOfFolder(folderId, folders), viewerOf(user));
}

/** Changing things inside a folder (add, rename, replace, pin, delete, move out): Manage anywhere; Manage own location in a location's folder the login is assigned to (an all-locations login: every location's, never Nation Wide). */
export function canWriteIn(user: Loose | null | undefined, folderId: string | null | undefined, folders: readonly ScopedFolder[]): boolean {
  if (!canViewTeamFiles(user)) return false;
  if (canManageTeamFiles(user)) return !folderId || Boolean(rootFolderOf(folderId, folders));
  if (!canManageLocalTeamFiles(user) || !folderId) return false;
  const place = placeOfFolder(folderId, folders);
  const viewer = viewerOf(user);
  return place.kind === 'location' && (viewer.all || viewer.locations.has(key(place.location)));
}

/** Whether the login can change anything anywhere (shows Upload and New folder). */
export const canChangeAnything = (user: Loose | null | undefined) => canManageTeamFiles(user) || canManageLocalTeamFiles(user);

/**
 * Every folder id a login may read: the folders of every readable top-level folder and everything inside. null = all of
 * them (an all-locations login, or no location folders exist). Files at the very top (no folder) are always readable, so
 * a query adds "or no parent" itself.
 */
export function readableFolderIds(user: Loose | null | undefined, folders: readonly ScopedFolder[]): string[] | null {
  const viewer = viewerOf(user);
  if (viewer.all) return null;
  const kids = new Map<string, string[]>();
  for (const f of folders) {
    const p = f.parentId ? String(f.parentId) : '';
    kids.set(p, [...(kids.get(p) ?? []), String(f._id)]);
  }
  const byId = new Map(folders.map((f) => [String(f._id), f]));
  const out: string[] = [];
  const walk = (id: string) => { out.push(id); for (const k of kids.get(id) ?? []) walk(k); };
  for (const id of kids.get('') ?? []) {
    if (inPlace(parsePlace(byId.get(id)?.scope), viewer)) walk(id);
  }
  return out;
}

/** The writable folders, for the Upload and Move choosers. The top ("All files") is offered only to Manage. */
export const writableFolders = <F extends ScopedFolder>(user: Loose | null | undefined, folders: readonly F[]): F[] =>
  folders.filter((f) => canWriteIn(user, f._id, folders));

/** The top-level folders in the order people expect: Nation Wide, then the login's own location(s), then the rest A–Z. */
export function orderRoots<T extends { name: string; scope?: string }>(roots: readonly T[], user: Loose | null | undefined): T[] {
  const viewer = viewerOf(user);
  const rank = (r: T) => {
    const p = parsePlace(r.scope);
    if (p.kind === 'nationwide') return 0;
    if (p.kind === 'location' && isMine(r.scope, viewer)) return 1;
    if (p.kind === 'general') return 2;
    return 3;
  };
  return [...roots].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/**
 * The built-in top-level folders that don't exist yet: Nation Wide, and one per location. Matched by place, never by name,
 * so a renamed location (or a person's own folder called "Seattle") doesn't confuse it. Hidden locations are left out by the caller.
 */
export function missingRoots(locations: readonly string[], folders: readonly ScopedFolder[]): { name: string; scope: string }[] {
  const have = new Set(folders.filter((f) => !f.parentId).map((f) => key(f.scope)));
  const want = [{ name: NATION_WIDE_NAME, scope: NATION_WIDE }, ...[...new Set(locations.map((l) => String(l).trim()).filter((l) => l && l !== '*'))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map((l) => ({ name: l, scope: locationScope(l) }))];
  return want.filter((w) => !have.has(key(w.scope)));
}

/** The line under a built-in top-level folder in the list: who it is for. '' for any other folder. */
export function placeLabel(scope: unknown, viewer: Viewer): string {
  const place = parsePlace(scope);
  if (place.kind === 'nationwide') return 'Shared with everyone';
  if (place.kind === 'location') return isMine(scope, viewer) ? `Your location · ${place.location}` : `${place.location} location`;
  return '';
}
