/** Team Files (the Dashboard's shared folders, files and links) on MongoDB: server.ts's own Mongoose calls, moved here. */
import mongoose from 'mongoose';
import SalesDashboardResource from '../../models/SalesDashboardResource.ts';
import type { Loose } from '../../types/records.ts';

/** Who added / last changed an item: the names the page shows. */
const WHO = [{ path: 'uploadedBy', select: 'username displayName' }, { path: 'updatedBy', select: 'username displayName' }];

export const list = async (parentId: string | null): Promise<Loose[]> =>
  SalesDashboardResource.find(parentId ? { parentId } : { parentId: null }).select('-content').populate(WHO).sort({ isFolder: -1, createdAt: -1, _id: -1 });

export const get = async (id: string): Promise<Loose | null> => SalesDashboardResource.findById(id).populate(WHO);

/** What the Team Files page lists: no file content and no thumbnail (a thumbnail can be 300 KB of text per row). */
const SLIM = '-content -thumbnail';
const oid = (id: string) => new mongoose.Types.ObjectId(id);

export const itemsIn = async (parentId: string | null): Promise<Loose[]> =>
  SalesDashboardResource.find({ parentId: parentId ? oid(parentId) : null }).select(SLIM).populate(WHO).sort({ isFolder: -1, createdAt: -1, _id: -1 });

/** Every folder, slim: the tree, trails and move checks. */
export async function folders(): Promise<{ _id: string; name: string; parentId: string | null; scope: string }[]> {
  const rows = await SalesDashboardResource.find({ isFolder: true }).select('name parentId scope').lean();
  return rows.map((f: Loose) => ({ _id: String(f._id), name: f.name, parentId: f.parentId ? String(f.parentId) : null, scope: f.scope || '' }));
}

/** Matches an item that sits at the very top or in one of the readable folders (`null` = no limit). */
const inReadable = (readable: string[] | null): Loose => (readable ? { $or: [{ parentId: null }, { parentId: { $in: readable.map(oid) } }] } : {});

/** How many files sit directly in each folder (null = the top); `parentIds` null = every folder. */
export async function fileCounts(parentIds: string[] | null): Promise<[string | null, number][]> {
  const match: Loose = { isFolder: { $ne: true } };
  if (parentIds) match.parentId = { $in: parentIds.map(oid) };
  const rows = await SalesDashboardResource.aggregate([{ $match: match }, { $group: { _id: '$parentId', n: { $sum: 1 } } }]);
  return rows.map((r: Loose) => [r._id ? String(r._id) : null, r.n as number]);
}

const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Files (never folders) whose name contains `term`, newest first, with the total that match. */
export async function search(term: string, limit: number, readable: string[] | null = null): Promise<{ items: Loose[]; total: number }> {
  const query = { isFolder: { $ne: true }, name: { $regex: escapeRegex(term), $options: 'i' }, ...inReadable(readable) };
  const [items, total] = await Promise.all([
    SalesDashboardResource.find(query).select(SLIM).populate(WHO).sort({ createdAt: -1, _id: -1 }).limit(limit),
    SalesDashboardResource.countDocuments(query)
  ]);
  return { items, total };
}

export const pinned = async (limit: number, readable: string[] | null = null): Promise<Loose[]> =>
  SalesDashboardResource.find({ pinned: true, isFolder: { $ne: true }, ...inReadable(readable) }).select(SLIM).populate(WHO).sort({ pinnedAt: -1, _id: -1 }).limit(limit);

/** The files changed most recently (updatedAt, else when they were added). */
export async function recent(limit: number, readable: string[] | null = null): Promise<Loose[]> {
  const rows = await SalesDashboardResource.aggregate([
    { $match: { isFolder: { $ne: true }, ...inReadable(readable) } },
    { $addFields: { modified: { $ifNull: ['$updatedAt', '$createdAt'] } } },
    { $sort: { modified: -1, _id: -1 } },
    { $limit: limit },
    { $project: { content: 0, thumbnail: 0, modified: 0 } }
  ]);
  return SalesDashboardResource.populate(rows.map((r: Loose) => SalesDashboardResource.hydrate(r)), WHO);
}

/** Every folder id and file under a folder (not the folder itself), for the delete check and the disk files. */
export async function subtree(id: string): Promise<{ folders: string[]; files: { _id: string; content: string }[] }> {
  const foldersUnder: string[] = [];
  const files: { _id: string; content: string }[] = [];
  const seen = new Set([id]);
  let frontier = [id];
  while (frontier.length) {
    const children: Loose[] = await SalesDashboardResource.find({ parentId: { $in: frontier.map(oid) } }).select('isFolder content').lean();
    frontier = [];
    for (const c of children) {
      if (c.isFolder) {
        if (seen.has(String(c._id))) continue;
        seen.add(String(c._id));
        foldersUnder.push(String(c._id));
        frontier.push(String(c._id));
      } else {
        files.push({ _id: String(c._id), content: c.content || '' });
      }
    }
  }
  return { folders: foldersUnder, files };
}

export async function create(fields: Loose, _id: string): Promise<Loose> {
  const doc = new SalesDashboardResource({ _id, ...fields });
  await doc.save();
  await doc.populate(WHO);
  return doc;
}

/** `patch` holds only what changes; `parentId: null` moves to the top. Answers the saved record (uploadedBy left as an id). */
export async function update(id: string, patch: Loose): Promise<Loose | null> {
  const doc = await SalesDashboardResource.findById(id);
  if (!doc) return null;
  const { uploadedBy, ...rest } = patch;
  Object.assign(doc, rest);
  if (uploadedBy) doc.uploadedBy = new mongoose.Types.ObjectId(uploadedBy);
  await doc.save();
  return doc;
}

/** Remove an item and, for a folder, everything under it. Answers every removed record's content (disk paths and links). */
export async function removeTree(id: string): Promise<string[]> {
  const contents: string[] = [];
  const walk = async (folderId: unknown) => {
    const children: Loose[] = await SalesDashboardResource.find({ parentId: folderId as never });
    for (const child of children) {
      if (child.isFolder) await walk(child._id);
      else if (child.content) contents.push(child.content);
      await SalesDashboardResource.findByIdAndDelete(child._id);
    }
  };
  const item: Loose | null = await SalesDashboardResource.findById(id);
  if (!item) return contents;
  if (item.isFolder) await walk(id);
  else if (item.content) contents.push(item.content);
  await SalesDashboardResource.findByIdAndDelete(id);
  return contents;
}
