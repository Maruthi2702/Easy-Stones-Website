import { mustStoreFiles } from '../services/fileStore.ts';
import { validateScalarRequest, scalarQuery, scalarParams } from '../server/scalarRequest.ts';
import type { Loose } from '../types/records.ts';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import express from 'express';
import fs from 'fs';
import path from 'path';
import * as teamFiles from '../db/teamFiles/index.ts';
import { isId } from '../db/ids.ts';
import { canViewTeamFiles } from '../utils/teamFilesAccess.ts';
import { canChangeAnything, canReadIn, canWriteIn, isPlaceRoot, readableFolderIds, parsePlace, rootFolderOf } from '../utils/teamFilesScope.ts';
import { throttledRoots } from '../services/teamFileRoots.ts';
import {
  canMoveInto, checkFolderName, checkItemName, checkUpload, isWebLink, pathTo, searchTerm, SEARCH_LIMIT, RECENT_LIMIT, PINNED_LIMIT
} from '../utils/teamFiles.ts';
import { displayNameOf } from '../utils/salesReps.ts';

/**
 * Team Files (2026-10-30): the Sales page's shared folders, files and links.
 * Design and plan: the claude.ai artifact **Team Files Page Canvas**
 * (https://claude.ai/artifact/NRBYg5zf4Ycw8NCuMrpd97). Records are
 * SalesDashboardResource; the rules are src/utils/teamFiles.ts. Every read and
 * write goes through src/db/teamFiles (MongoDB or Postgres by DB_SMALL), never
 * the model directly: the data is on Postgres, so a route that used Mongoose
 * would have written to the stale copy.
 *
 *   GET    /api/team-files?folder=<id>        View   the folder, its trail, its items (no content)
 *   GET    /api/team-files/tree               View   every folder with its own file count
 *   GET    /api/team-files/search?q=          View   files by name in every folder, with their trail
 *   GET    /api/team-files/pinned             View   pinned files, newest pin first
 *   GET    /api/team-files/recent             View   the most recently changed files
 *   GET    /api/team-files/:id                View   one item with its content
 *   POST   /api/team-files                    Manage upload a file (multipart `file`) or a link (`url`)
 *   POST   /api/team-files/folders            Manage { name, parentId }
 *   PATCH  /api/team-files/:id                Manage { name?, parentId?, pinned? }: rename, move, pin
 *   PUT    /api/team-files/:id                Manage replace the file (multipart) or the link (`url`)
 *   GET    /api/team-files/:id/delete-summary Manage { folders, files } a delete would take
 *   DELETE /api/team-files/:id                Manage the item, and for a folder everything inside it
 *
 * The old /api/sales-dashboard/* routes answer through createLegacyTeamFilesRouter
 * below, with their old shapes, until cached apps update (KNOWN_ISSUES.md,
 * Cleanup due). Every write emits `resource_update` so open pages refresh.
 *
 *   app.use('/api/team-files', createTeamFilesRouter(deps));
 *   app.use('/api/sales-dashboard', createLegacyTeamFilesRouter(deps));
 *
 * deps: { authenticate, upload (multer middleware for one `file`),
 *         uploadFile(buffer, folder, name), storeRaw?, publicDir, getNowLocalISO }
 */

/** A record as the page reads it: names for who added / changed it, ids as strings. */
const shape = (doc: Loose) => {
  const r = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  r._id = String(r._id);
  r.parentId = r.parentId ? String(r.parentId) : null;
  r.uploadedByName = r.uploadedBy && typeof r.uploadedBy === 'object' ? displayNameOf(r.uploadedBy) : '';
  r.updatedByName = r.updatedBy && typeof r.updatedBy === 'object' ? displayNameOf(r.updatedBy) : '';
  return r;
};

/** Every folder, slim (the tree, trails and move checks). */
const allFolders = () => teamFiles.folders();

/** How many files (not folders) sit directly in each of `parentIds` (null = every folder). The top is the `null` key. */
const fileCounts = async (parentIds: string[] | null) => new Map(await teamFiles.fileCounts(parentIds));

export type TeamFilesDependencies = {
  authenticate: RequestHandler;
  upload: RequestHandler;
  uploadFile: (buffer: Buffer, folder: string, name: string) => Promise<{ url: string }>;
  /**
   * Puts a non-image file (a PDF, a sheet) in the file store (S3 / Cloudinary) and answers its address; null when no
   * store is configured, and only then does the file go to `publicDir` (local dev). The disk is wiped by every Render
   * deploy and a Lambda can't write to it, so a stored `/uploads/…` address is a dead link (2026-12-20).
   */
  storeRaw?: (buffer: Buffer, key: string) => Promise<{ url: string } | null>;
  publicDir: string;
  getNowLocalISO: () => string;
  /** Every location's name, for making each one's built-in folder (left out, no folders are made). */
  locationNames?: () => Promise<string[]>;
};

export function createTeamFilesCore({ uploadFile, storeRaw, publicDir, getNowLocalISO, locationNames }: Pick<TeamFilesDependencies, 'uploadFile' | 'storeRaw' | 'publicDir' | 'getNowLocalISO' | 'locationNames'>) {
  const ensureRoots = throttledRoots(locationNames, getNowLocalISO);
  const uploadDir = path.join(publicDir, 'uploads', 'resources');

  /** A file from multer as stored content: every file to the file store (Cloudinary or S3); disk only when none is configured (local dev). */
  const storeFile = async (file: Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype'> & Partial<Pick<Express.Multer.File, 'size'>>) => {
    const suffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    if (file.mimetype?.startsWith('image/')) {
      const result = await uploadFile(file.buffer, 'Resources', `res_${suffix}`);
      return { content: result.url, contentType: 'image/webp', size: file.size ?? file.buffer?.length };
    }
    const ext = path.extname(file.originalname || '');
    const base = path.basename(file.originalname || 'file', ext).replace(/[^a-zA-Z0-9]/g, '_') || 'file';
    const filename = `${base}_${suffix}${ext.replace(/[^.a-zA-Z0-9]/g, '')}`;
    const stored = await storeRaw?.(file.buffer, `Resources/${filename}`);
    if (stored) return { content: stored.url, contentType: file.mimetype || 'application/octet-stream', size: file.size ?? file.buffer?.length };
    if (mustStoreFiles()) throw new Error('File storage is not configured.'); // production never writes to the disk
    await fs.promises.mkdir(uploadDir, { recursive: true });
    await fs.promises.writeFile(path.join(uploadDir, filename), file.buffer);
    return { content: `/uploads/resources/${filename}`, contentType: file.mimetype || 'application/octet-stream', size: file.size ?? file.buffer?.length };
  };

  /** Remove a disk file we stored; never anything outside uploads/resources. */
  const removeStored = async (content: unknown) => {
    if (typeof content !== 'string' || !content.startsWith('/uploads/resources/')) return;
    const target = path.resolve(publicDir, `.${content}`);
    if (!target.startsWith(path.resolve(uploadDir) + path.sep)) return;
    try { await fs.promises.unlink(target); } catch { /* already gone — not fatal */ }
  };

  /** Delete an item, and for a folder everything under it; disk files after the records. */
  const deleteItem = async (item: Loose) => {
    const inside = item.isFolder ? await teamFiles.subtreeOf(String(item._id)) : { folders: [], files: [] };
    const stored = await teamFiles.removeResourceTree(String(item._id));
    await Promise.all(stored.map(removeStored));
    return { folders: inside.folders.length, files: inside.files.length };
  };

  /** null (the top) or an existing folder's id; `false` when it names something else. */
  const parentFrom = async (value: unknown) => {
    if (value === undefined || value === null || value === '' || value === 'null' || value === 'root') return null;
    if (!isId(String(value))) return false;
    const folder = await teamFiles.getResource(String(value));
    return folder?.isFolder ? String(folder._id) : false;
  };

  const thumbnailFrom = (value: unknown) => (
    typeof value === 'string' && value.startsWith('data:image/') && value.length < 300_000 ? value : ''
  );

  const emit = (req: Request) => req.app.get('io')?.emit?.('resource_update');

  return { storeFile, removeStored, deleteItem, parentFrom, thumbnailFrom, emit, now: getNowLocalISO, ensureRoots };
}

const requireView = (req: Request, res: Response, next: NextFunction) => (
  canViewTeamFiles(req.user) ? next() : res.status(403).json({ message: 'Your role can’t open Team Files.' })
);
/** Can change something somewhere (Manage, or Manage own location); which folders is checked per request by `refuseWrite`. */
const requireManage = (req: Request, res: Response, next: NextFunction) => (
  canChangeAnything(req.user) && canViewTeamFiles(req.user) ? next() : res.status(403).json({ message: 'Your role can’t change Team Files.' })
);

type Folders = Awaited<ReturnType<typeof teamFiles.folders>>;

/** Why this login can't change things in a folder, in words for the dialog. */
const whyNot = (folderId: string | null, folders: Folders) => {
  const place = parsePlace(rootFolderOf(folderId, folders)?.scope);
  if (place.kind === 'location') return `Only people at ${place.location} can change files in this folder.`;
  return 'Only people with Manage Team Files can change files here.';
};

/** Answers 403 and returns true when the login can't change things in `folderId` (null = the very top). */
const refuseWrite = (req: Request, res: Response, folderId: string | null, folders: Folders): boolean => {
  if (canWriteIn(req.user, folderId, folders)) return false;
  res.status(403).json({ message: whyNot(folderId, folders) });
  return true;
};

const BUILT_IN = 'That folder is built in. It can’t be renamed, moved or deleted.';
const userIdOf = (req: Request) => {
  const id = String(req.userId || req.user?._id || req.user?.id || '');
  return isId(id) ? id : undefined;
};

export default function createTeamFilesRouter(deps: TeamFilesDependencies) {
  const { authenticate, upload } = deps;
  const core = createTeamFilesCore(deps);
  const router = express.Router();
  const view = [authenticate, requireView];
  const manage = [authenticate, requireManage];

  const findItem = async (req: Request, res: Response) => {
  const requestParams = scalarParams(req);
    if (!isId(requestParams.id)) { res.status(404).json({ message: 'That file or folder no longer exists.' }); return null; }
    const item = await teamFiles.getResource(String(requestParams.id));
    if (!item) { res.status(404).json({ message: 'That file or folder no longer exists.' }); return null; }
    return item;
  };

  router.get('/', ...view, validateScalarRequest, async (req, res) => {
  const requestQuery = scalarQuery(req);
    try {
      const folderId = requestQuery.folder && requestQuery.folder !== 'root' ? String(requestQuery.folder) : null;
      await core.ensureRoots();
      const folders = await allFolders();
      const trail = pathTo(folderId, folders);
      if (folderId && !trail) return res.status(404).json({ message: 'That folder was deleted or moved.', folderGone: true });
      if (folderId && !canReadIn(req.user, folderId, folders)) return res.status(404).json({ message: 'That folder isn’t available to you.', folderGone: true });
      const items = (await teamFiles.itemsIn(folderId)).filter((i) => !folderId && i.isFolder ? canReadIn(req.user, String(i._id), folders) : true);
      const subIds = items.filter((i) => i.isFolder).map((i) => String(i._id));
      const counts = subIds.length ? await fileCounts(subIds) : new Map();
      res.json({
        folder: folderId ? { _id: folderId, name: trail!.at(-1)!.name } : null,
        path: trail,
        canWrite: canWriteIn(req.user, folderId, folders),
        items: items.map((i) => ({ ...shape(i), ...(i.isFolder ? { files: counts.get(String(i._id)) || 0 } : {}) }))
      });
    } catch (error) {
      console.error('Team Files list failed:', error);
      res.status(500).json({ message: 'Couldn’t load Team Files. Try again.' });
    }
  });

  router.get('/tree', ...view, async (req, res) => {
    try {
      await core.ensureRoots();
      const folders = await allFolders();
      const counts = await fileCounts(null);
      res.json({
        folders: folders.filter((f) => canReadIn(req.user, f._id, folders)).map((f) => ({ ...f, files: counts.get(f._id) || 0 })),
        topFiles: counts.get(null) || 0
      });
    } catch (error) {
      console.error('Team Files tree failed:', error);
      res.status(500).json({ message: 'Couldn’t load the folders. Try again.' });
    }
  });

  router.get('/search', ...view, validateScalarRequest, async (req, res) => {
  const requestQuery = scalarQuery(req);
    const term = searchTerm(String(requestQuery.q || ''));
    if (!term) return res.json({ items: [], total: 0 });
    try {
      const folders = await allFolders();
      const { items: hits, total } = await teamFiles.searchFiles(term, SEARCH_LIMIT, readableFolderIds(req.user, folders));
      res.json({
        total,
        items: hits.map((h) => {
          const r = shape(h);
          return { ...r, path: pathTo(r.parentId, folders) || [] };
        })
      });
    } catch (error) {
      console.error('Team Files search failed:', error);
      res.status(500).json({ message: 'Search failed. Try again.' });
    }
  });

  const listOf = (read: (readable: string[] | null) => Promise<Loose[]>) => async (req: Request, res: Response) => {
    try {
      const folders = await allFolders();
      const items = await read(readableFolderIds(req.user, folders));
      res.json({ items: items.map((i) => { const r = shape(i); return { ...r, path: pathTo(r.parentId, folders) || [] }; }) });
    } catch (error) {
      console.error('Team Files list failed:', error);
      res.status(500).json({ message: 'Couldn’t load Team Files. Try again.' });
    }
  };
  router.get('/pinned', ...view, listOf((readable) => teamFiles.pinnedFiles(PINNED_LIMIT, readable)));
  // updatedAt only exists on records changed since 2026-10-30; the day they were added orders the rest.
  router.get('/recent', ...view, listOf((readable) => teamFiles.recentFiles(RECENT_LIMIT, readable)));

  router.get('/:id', ...view, validateScalarRequest, async (req, res) => {
    try {
      const item = await findItem(req, res);
      if (!item) return;
      const folders = await allFolders();
      if (!canReadIn(req.user, item.isFolder ? String(item._id) : (item.parentId ? String(item.parentId) : null), folders)) {
        return res.status(404).json({ message: 'That file or folder no longer exists.' });
      }
      res.json(shape(item));
    } catch (error) {
      console.error('Team Files read failed:', error);
      res.status(500).json({ message: 'Couldn’t open that file. Try again.' });
    }
  });

  router.post('/', ...manage, upload, async (req, res) => {
    try {
      const kind = req.body.kind === 'link' || req.body.type === 'link' ? 'link' : 'file';
      const problem = checkUpload({ kind, name: req.body.name, hasFile: Boolean(req.file), fileSize: req.file?.size, url: req.body.url ?? req.body.content });
      if (problem) return res.status(400).json({ message: problem });
      const parentId = await core.parentFrom(req.body.parentId);
      if (parentId === false) return res.status(400).json({ message: 'That folder no longer exists.', folderGone: true });
      if (refuseWrite(req, res, parentId, await allFolders())) return;
      const stored = kind === 'link'
        ? { content: String(req.body.url ?? req.body.content).trim(), contentType: 'text/uri-list' }
        : await core.storeFile(req.file!);
      const item = await teamFiles.createResource({
        name: String(req.body.name).trim(),
        type: kind,
        ...stored,
        isFolder: false,
        parentId,
        thumbnail: core.thumbnailFrom(req.body.thumbnail),
        uploadedBy: userIdOf(req),
        createdAt: core.now()
      });
      core.emit(req);
      res.status(201).json(shape(item));
    } catch (error) {
      console.error('Team Files upload failed:', error);
      res.status(500).json({ message: 'The upload didn’t save. Try again.' });
    }
  });

  router.post('/folders', ...manage, async (req, res) => {
    try {
      const problem = checkFolderName(req.body?.name);
      if (problem) return res.status(400).json({ message: problem });
      const parentId = await core.parentFrom(req.body?.parentId);
      if (parentId === false) return res.status(400).json({ message: 'That folder no longer exists.', folderGone: true });
      if (refuseWrite(req, res, parentId, await allFolders())) return;
      const folder = await teamFiles.createResource({
        name: String(req.body.name).replace(/\s+/g, ' ').trim(),
        type: 'folder',
        content: '',
        contentType: 'application/vnd.google-apps.folder',
        isFolder: true,
        parentId,
        uploadedBy: userIdOf(req),
        createdAt: core.now()
      });
      core.emit(req);
      res.status(201).json({ ...shape(folder), files: 0 });
    } catch (error) {
      console.error('Team Files new folder failed:', error);
      res.status(500).json({ message: 'The folder didn’t save. Try again.' });
    }
  });

  router.patch('/:id', ...manage, validateScalarRequest, async (req, res) => {
    try {
      const item = await findItem(req, res);
      if (!item) return;
      const body = req.body || {};
      const id = String(item._id);
      const here = item.parentId ? String(item.parentId) : null;
      const patch: Loose = {};
      const placed = await allFolders();
      if (refuseWrite(req, res, here, placed)) return;
      if (item.isFolder && isPlaceRoot(item) && (body.name !== undefined || body.parentId !== undefined)) return res.status(400).json({ message: BUILT_IN });
      if (body.name !== undefined) {
        const problem = item.isFolder ? checkFolderName(body.name) : checkItemName(body.name);
        if (problem) return res.status(400).json({ message: problem });
        const name = String(body.name).replace(/\s+/g, ' ').trim();
        if (name !== item.name) patch.name = name;
      }
      if (body.parentId !== undefined) {
        const target = body.parentId === null || body.parentId === '' || body.parentId === 'root' ? null : String(body.parentId);
        if (target !== here) {
          const folders = placed;
          if (target && !folders.some((f) => f._id === target)) return res.status(400).json({ message: 'That folder no longer exists.' });
          if (target && refuseWrite(req, res, target, folders)) return;
          if (!target && !canWriteIn(req.user, null, folders)) { res.status(403).json({ message: whyNot(null, folders) }); return; }
          if (!canMoveInto({ _id: id, isFolder: item.isFolder, parentId: here }, target, folders)) {
            const why = target && !folders.some((f) => f._id === target)
              ? 'That folder no longer exists.'
              : 'A folder can’t go inside itself or one of its own folders.';
            return res.status(400).json({ message: why });
          }
          patch.parentId = target;
        }
      }
      // A pin isn't a change to the file: Modified and Recent stay as they were.
      if (patch.name !== undefined || patch.parentId !== undefined) {
        patch.updatedAt = core.now();
        patch.updatedBy = userIdOf(req);
      }
      if (body.pinned !== undefined) {
        if (item.isFolder) return res.status(400).json({ message: 'Only files and links can be pinned.' });
        const pinned = body.pinned === true || body.pinned === 'true';
        if (pinned !== Boolean(item.pinned)) {
          patch.pinned = pinned;
          patch.pinnedAt = pinned ? core.now() : undefined;
          patch.pinnedBy = pinned ? userIdOf(req) : undefined;
        }
      }
      if (Object.keys(patch).length) {
        await teamFiles.updateResource(id, patch);
        core.emit(req);
      }
      const saved = await teamFiles.getResource(id);
      res.json(shape(saved!));
    } catch (error) {
      console.error('Team Files change failed:', error);
      res.status(500).json({ message: 'The change didn’t save. Try again.' });
    }
  });

  router.put('/:id', ...manage, upload, validateScalarRequest, async (req, res) => {
    try {
      const item = await findItem(req, res);
      if (!item) return;
      if (item.isFolder) return res.status(400).json({ message: 'A folder has no file to replace. Rename it instead.' });
      if (refuseWrite(req, res, item.parentId ? String(item.parentId) : null, await allFolders())) return;
      const old = item.content;
      const patch: Loose = {};
      if (item.type === 'link') {
        const url = String(req.body.url ?? req.body.content ?? '').trim();
        if (!isWebLink(url)) return res.status(400).json({ message: 'The link must start with http:// or https://.' });
        patch.content = url;
      } else {
        const problem = checkUpload({ kind: 'file', name: req.body.name || item.name, hasFile: Boolean(req.file), fileSize: req.file?.size });
        if (problem) return res.status(400).json({ message: problem });
        Object.assign(patch, await core.storeFile(req.file!));
        patch.thumbnail = core.thumbnailFrom(req.body.thumbnail);
      }
      if (req.body.name !== undefined && String(req.body.name).trim()) patch.name = String(req.body.name).replace(/\s+/g, ' ').trim();
      patch.updatedAt = core.now();
      patch.updatedBy = userIdOf(req);
      await teamFiles.updateResource(String(item._id), patch);
      if (patch.content !== old) await core.removeStored(old);
      core.emit(req);
      res.json(shape((await teamFiles.getResource(String(item._id)))!));
    } catch (error) {
      console.error('Team Files replace failed:', error);
      res.status(500).json({ message: 'The new file didn’t save. Try again.' });
    }
  });

  router.get('/:id/delete-summary', ...manage, validateScalarRequest, async (req, res) => {
    try {
      const item = await findItem(req, res);
      if (!item) return;
      if (refuseWrite(req, res, item.parentId ? String(item.parentId) : null, await allFolders())) return;
      if (!item.isFolder) return res.json({ folders: 0, files: 0 });
      const { folders, files } = await teamFiles.subtreeOf(String(item._id));
      res.json({ folders: folders.length, files: files.length });
    } catch (error) {
      console.error('Team Files delete summary failed:', error);
      res.status(500).json({ message: 'Couldn’t count what’s inside. Try again.' });
    }
  });

  router.delete('/:id', ...manage, validateScalarRequest, async (req, res) => {
    try {
      const item = await findItem(req, res);
      if (!item) return;
      if (refuseWrite(req, res, item.parentId ? String(item.parentId) : null, await allFolders())) return;
      if (item.isFolder && isPlaceRoot(item)) return res.status(400).json({ message: BUILT_IN });
      const removed = await core.deleteItem(item);
      core.emit(req);
      res.json({ deleted: true, ...removed });
    } catch (error) {
      console.error('Team Files delete failed:', error);
      res.status(500).json({ message: 'The delete didn’t go through. Try again.' });
    }
  });

  return router;
}

/**
 * The old Dashboard routes, kept with their old request and answer shapes for
 * apps still running the cached screen: /resources?parentId= (an array),
 * /resources/:id, /upload (file, link or folder), PUT and DELETE /resources/:id.
 * Same switches as the new routes. Remove with KNOWN_ISSUES.md's Cleanup due.
 */
export function createLegacyTeamFilesRouter(deps: TeamFilesDependencies) {
  const { authenticate, upload } = deps;
  const core = createTeamFilesCore(deps);
  const router = express.Router();
  const view = [authenticate, requireView];
  const manage = [authenticate, requireManage];
  router.get('/resources', ...view, validateScalarRequest, async (req, res) => {
  const requestQuery = scalarQuery(req);
    try {
      const { parentId } = requestQuery;
      if (parentId && !isId(String(parentId))) return res.json([]);
      const folders = await allFolders();
      if (parentId && !canReadIn(req.user, String(parentId), folders)) return res.json([]);
      const items = await teamFiles.listResources(parentId ? String(parentId) : null);
      res.json(parentId ? items : items.filter((i) => !i.isFolder || canReadIn(req.user, String(i._id), folders)));
    } catch (error) {
      console.error('Error fetching dashboard resources:', error);
      res.status(500).json({ message: 'Failed to fetch dashboard resources' });
    }
  });

  router.get('/resources/:id', ...view, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    try {
      if (!isId(requestParams.id)) return res.status(404).json({ message: 'Resource not found' });
      const item = await teamFiles.getResource(String(requestParams.id));
      if (!item) return res.status(404).json({ message: 'Resource not found' });
      if (!canReadIn(req.user, item.isFolder ? String(item._id) : (item.parentId ? String(item.parentId) : null), await allFolders())) return res.status(404).json({ message: 'Resource not found' });
      res.json(item);
    } catch {
      res.status(500).json({ message: 'Failed to fetch resource' });
    }
  });

  router.post('/upload', ...manage, upload, async (req, res) => {
    try {
      const { name, type, content: linkContent, isFolder, thumbnail } = req.body;
      const folder = isFolder === 'true' || isFolder === true;
      const parentId = await core.parentFrom(req.body.parentId);
      if (parentId === false) return res.status(400).json({ message: 'That folder no longer exists.' });
      if (refuseWrite(req, res, parentId, await allFolders())) return;
      let stored!: Loose;
      if (folder) {
        const problem = checkFolderName(name);
        if (problem) return res.status(400).json({ message: problem });
        stored = { content: '', contentType: 'application/vnd.google-apps.folder' };
      } else if (req.file) {
        stored = await core.storeFile(req.file!);
      } else if (type === 'link' && isWebLink(String(linkContent || ''))) {
        stored = { content: String(linkContent).trim(), contentType: 'text/uri-list' };
      } else {
        return res.status(400).json({ message: 'Invalid resource data' });
      }
      if (!String(name || '').trim()) return res.status(400).json({ message: 'Give it a name.' });
      const item = await teamFiles.createResource({
        name: String(name).trim(),
        type: folder ? 'folder' : (type === 'link' ? 'link' : 'file'),
        ...stored,
        isFolder: folder,
        parentId,
        thumbnail: core.thumbnailFrom(thumbnail),
        uploadedBy: userIdOf(req),
        createdAt: core.now()
      });
      core.emit(req);
      res.status(201).json(item);
    } catch (error) {
      console.error('Error uploading dashboard resource:', error);
      res.status(500).json({ message: 'Failed to upload resource' });
    }
  });

  router.put('/resources/:id', ...manage, upload, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    try {
      if (!isId(requestParams.id)) return res.status(404).json({ message: 'Resource not found' });
      const item = await teamFiles.getResource(String(requestParams.id));
      if (!item) return res.status(404).json({ message: 'Resource not found' });
      if (refuseWrite(req, res, item.parentId ? String(item.parentId) : null, await allFolders())) return;
      if (item.isFolder && isPlaceRoot(item)) return res.status(400).json({ message: BUILT_IN });
      const { name, type, content: linkContent, thumbnail } = req.body;
      const old = item.content;
      const patch: Loose = {};
      if (name && String(name).trim()) patch.name = String(name).trim();
      if (req.file) {
        Object.assign(patch, await core.storeFile(req.file!));
      } else if (type === 'link' && linkContent) {
        if (!isWebLink(String(linkContent))) return res.status(400).json({ message: 'The link must start with http:// or https://.' });
        patch.content = String(linkContent).trim();
        patch.contentType = 'text/uri-list';
      }
      const thumb = core.thumbnailFrom(thumbnail);
      if (thumb) patch.thumbnail = thumb;
      patch.updatedAt = core.now();
      patch.updatedBy = userIdOf(req);
      const saved = await teamFiles.updateResource(String(item._id), patch);
      if (patch.content !== undefined && patch.content !== old) await core.removeStored(old);
      core.emit(req);
      res.json(saved);
    } catch (error) {
      console.error('Error updating dashboard resource:', error);
      res.status(500).json({ message: 'Failed to update resource' });
    }
  });

  router.delete('/resources/:id', ...manage, validateScalarRequest, async (req, res) => {
  const requestParams = scalarParams(req);
    try {
      if (!isId(requestParams.id)) return res.status(404).json({ message: 'Resource not found' });
      const item = await teamFiles.getResource(String(requestParams.id));
      if (!item) return res.status(404).json({ message: 'Resource not found' });
      if (refuseWrite(req, res, item.parentId ? String(item.parentId) : null, await allFolders())) return;
      if (item.isFolder && isPlaceRoot(item)) return res.status(400).json({ message: BUILT_IN });
      await core.deleteItem(item);
      core.emit(req);
      res.json({ message: 'Resource deleted successfully' });
    } catch (error) {
      console.error('Error deleting resource:', error);
      res.status(500).json({ message: 'Failed to delete resource' });
    }
  });

  return router;
}
