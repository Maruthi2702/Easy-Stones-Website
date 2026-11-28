/**
 * Team Files' data layer (the Dashboard's folders, files and links): the routes read and write through these, and each picks
 * MongoDB or Postgres by the small ones' switch (`DB_SMALL`, src/db/appDb.ts). Both answer the same (teamFiles.parity.test.ts).
 */
import { appDb, areaOn } from '../appDb.ts';
import { newId } from '../ids.ts';
import * as mongo from './mongo.ts';
import * as pg from './postgres.ts';
import type { Loose } from '../../types/records.ts';

const onPostgres = () => areaOn('small') === 'postgres';

export async function listResources(parentId: string | null) { return onPostgres() ? pg.list(await appDb(), parentId) : mongo.list(parentId); }
export async function getResource(id: string) { return onPostgres() ? pg.get(await appDb(), id) : mongo.get(id); }
export async function createResource(fields: Loose) {
  const id = newId();
  return onPostgres() ? pg.create(await appDb(), fields, id) : mongo.create(fields, id);
}
export async function updateResource(id: string, patch: Loose) { return onPostgres() ? pg.update(await appDb(), id, patch) : mongo.update(id, patch); }
/** Removes the item (and a folder's whole tree); answers the content of every file removed, for the disk files. */
export async function removeResourceTree(id: string) { return onPostgres() ? pg.removeTree(await appDb(), id) : mongo.removeTree(id); }

// The Team Files page's reads (slim: no content or thumbnail; who added and last changed each item by name).
export async function itemsIn(parentId: string | null) { return onPostgres() ? pg.itemsIn(await appDb(), parentId) : mongo.itemsIn(parentId); }
/** Every folder: id, name, parent. */
export async function folders() { return onPostgres() ? pg.folders(await appDb()) : mongo.folders(); }
/** [folder id | null for the top, files directly inside]; `parentIds` null = every folder. */
export async function fileCounts(parentIds: string[] | null) { return onPostgres() ? pg.fileCounts(await appDb(), parentIds) : mongo.fileCounts(parentIds); }
/** Files whose name contains `term` (already trimmed), newest first, and how many match in all. `readable`: only files at the top or in these folders (null = no limit); the same for Pinned and Recent. */
export async function searchFiles(term: string, limit: number, readable: string[] | null = null) { return onPostgres() ? pg.search(await appDb(), term, limit, readable) : mongo.search(term, limit, readable); }
export async function pinnedFiles(limit: number, readable: string[] | null = null) { return onPostgres() ? pg.pinned(await appDb(), limit, readable) : mongo.pinned(limit, readable); }
/** Files by when they last changed (updatedAt, else when they were added). */
export async function recentFiles(limit: number, readable: string[] | null = null) { return onPostgres() ? pg.recent(await appDb(), limit, readable) : mongo.recent(limit, readable); }
/** The folders and files under a folder, at any depth (not the folder itself). */
export async function subtreeOf(id: string) { return onPostgres() ? pg.subtree(await appDb(), id) : mongo.subtree(id); }
