/**
 * Team Files' data layer: each call run on MongoDB, then on Postgres, must answer the same and leave the same rows behind
 * (the copy's own check against MongoDB is the spec).
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { openWriteParity, type WriteParity } from '../customers/writes/writeParity.ts';
import { normalize } from '../customers/parity.ts';
import '../../models/User.ts';
import * as files from './index.ts';
import type { Loose } from '../../types/records.ts';

vi.setConfig({ testTimeout: 90_000 });

const ids = vi.hoisted(() => ({ made: [] as string[], used: 0 }));
vi.mock('../ids.ts', async original => {
  const real = await original<typeof import('../ids.ts')>();
  return { ...real, newId: () => { ids.made[ids.used] ??= real.newId(); return ids.made[ids.used++]; } };
});

const dana = String(new mongoose.Types.ObjectId()), gone = String(new mongoose.Types.ObjectId());
let t: WriteParity;
beforeAll(async () => {
  t = await openWriteParity(async db => {
    await db.collection('roles').insertOne({ _id: new mongoose.Types.ObjectId(), name: 'staff', displayName: 'Staff', permissions: [] });
    await db.collection('users').insertOne({ _id: new mongoose.Types.ObjectId(dana), username: 'dana', password: 'x', role: 'staff', email: 'd@x.test', displayName: 'Dana', isActive: true });
  }, 'DB_SMALL');
}, 240000);
afterAll(async () => { await t?.close(); });

async function same<T>(run: () => Promise<T>, tidy: (v: T) => unknown = v => v) {
  ids.made.length = 0;
  const { mongo, postgres } = await t.both(async () => { ids.used = 0; return JSON.parse(JSON.stringify(await run() ?? null)); });
  expect(normalize(tidy(postgres as T))).toEqual(normalize(tidy(mongo as T)));
  expect(await t.differences()).toEqual([]);
  return mongo as T;
}
// One fixed time per name, so the same call on both databases saves the same text.
const times = new Map<string, string>();
const at = (name: string) => { if (!times.has(name)) times.set(name, `2026-11-10T09:${String(times.size).padStart(2, '0')}:00.000`); return times.get(name)!; };
const folder = (name: string, parentId: string | null = null) => ({ name, type: 'folder', content: '', contentType: 'application/vnd.google-apps.folder', isFolder: true, parentId, thumbnail: '', uploadedBy: dana, createdAt: at(name) });
const link = (name: string, parentId: string | null = null, by: string | null = dana) => ({ name, type: 'link', content: `https://x.test/${name}`, contentType: 'text/uri-list', isFolder: false, parentId, thumbnail: '', uploadedBy: by, createdAt: at(name) });

describe('Team Files', () => {
  it('makes folders and links, lists folders first and newest first, with the uploader', async () => {
    const top = await same(() => files.createResource(folder('Price lists'))) as Loose;
    const inner = await same(() => files.createResource(folder('2026', String(top._id)))) as Loose;
    await same(() => files.createResource(link('Slab chart', String(top._id))));
    await same(() => files.createResource(link('From someone deleted', String(top._id), gone)));
    await same(() => files.createResource(link(' Spaced name ', null)));
    const topList = await same(() => files.listResources(null)) as Loose[];
    expect(topList.map(r => r.name)).toEqual(['Price lists', 'Spaced name']);
    expect((await same(() => files.listResources(String(top._id)))) as Loose[]).toHaveLength(3);
    const one = await same(() => files.getResource(String(inner._id))) as Loose;
    expect(one.uploadedBy.username).toBe('dana');
    expect(await same(() => files.getResource('0'.repeat(24)))).toBeNull();
  });

  it('refuses what the schema refuses, and a bad id', async () => {
    const attempt = async (run: () => Promise<unknown>) => run().then(() => 'saved', () => 'refused');
    const { mongo, postgres } = await t.both(async () => [
      await attempt(() => files.createResource({ ...link('x'), name: '' })),
      await attempt(() => files.createResource({ ...link('x'), content: '' })),
      await attempt(() => files.getResource('nope')),
      await attempt(() => files.listResources('nope'))
    ]);
    expect(postgres).toEqual(mongo);
    expect(mongo).toEqual(['refused', 'refused', 'refused', 'refused']);
    expect(await t.differences()).toEqual([]);
  });

  it('renames, moves, replaces content and takes the editor as the uploader', async () => {
    const top = ((await t.on('mongo', () => files.listResources(null))) as Loose[]).find(r => r.name === 'Price lists')!;
    const doc = ((await t.on('mongo', () => files.listResources(String(top._id)))) as Loose[]).find(r => r.name === 'Slab chart')!;
    await same(() => files.updateResource(String(doc._id), { name: 'Slab chart v2', parentId: null, uploadedBy: dana, content: 'https://x.test/new', contentType: 'text/uri-list', thumbnail: 'data:image/png;base64,AAA' }));
    await same(() => files.updateResource(String(doc._id), { parentId: String(top._id) }));
    expect(await same(() => files.updateResource('0'.repeat(24), { name: 'x' }))).toBeNull();
  });

  it('deletes a folder with everything inside it and answers the stored contents', async () => {
    const top = ((await t.on('mongo', () => files.listResources(null))) as Loose[]).find(r => r.name === 'Price lists')!;
    const removed = await same(() => files.removeResourceTree(String(top._id)), v => [...(v as string[])].sort()) as string[];
    expect(removed.length).toBeGreaterThan(0);
    expect((await same(() => files.listResources(null))) as Loose[]).toHaveLength(1);
    expect(await same(() => files.removeResourceTree('0'.repeat(24)))).toEqual([]);
  });
});

describe('Team Files page reads', () => {
  const file = (name: string, parentId: string | null, more: Loose = {}) => ({ ...link(name, parentId), type: 'file', content: `/uploads/resources/${name}.pdf`, contentType: 'application/pdf', thumbnail: 'data:image/png;base64,AAA', size: 1000, ...more });
  let top: Loose, sub: Loose, other: Loose;

  it('lists a folder without content or thumbnails, folders first, naming who added and changed each item', async () => {
    top = await same(() => files.createResource(folder('Brochures'))) as Loose;
    sub = await same(() => files.createResource(folder('2026', String(top._id)))) as Loose;
    other = await same(() => files.createResource(folder('Forms'))) as Loose;
    await same(() => files.createResource(file('Moda 2026 brochure', String(top._id), { updatedAt: '2026-11-20T10:00:00.000', updatedBy: dana })));
    await same(() => files.createResource(file('Care guide 100% quartz', String(sub._id))));
    await same(() => files.createResource(file('Spec sheet', String(sub._id), { size: undefined })));
    const items = await same(() => files.itemsIn(String(top._id))) as Loose[];
    expect(items.map(i => i.name)).toEqual(['2026', 'Moda 2026 brochure']);
    expect(items.every(i => i.content === undefined && i.thumbnail === undefined)).toBe(true);
    expect(items[1].uploadedBy).toMatchObject({ username: 'dana', displayName: 'Dana' });
    expect(items[1].updatedBy).toMatchObject({ username: 'dana', displayName: 'Dana' });
    expect(items[1].size).toBe(1000);
    expect((await same(() => files.itemsIn('0'.repeat(24)))) as Loose[]).toEqual([]);
  });

  it('answers every folder and the files directly inside each', async () => {
    const all = await same(() => files.folders(), v => (v as Loose[]).map(f => f.name).sort()) as Loose[];
    expect(all.map(f => f.name).sort()).toEqual(['2026', 'Brochures', 'Forms']);
    const counts = new Map(await same(() => files.fileCounts(null), v => [...(v as [string | null, number][])].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) as [string | null, number][]);
    expect(counts.get(String(sub._id))).toBe(2);
    expect(counts.get(String(top._id))).toBe(1);
    expect(counts.get(null)).toBe(1); // the earlier test's top-level "Spaced name"
    const some = new Map(await same(() => files.fileCounts([String(sub._id)])) as [string | null, number][]);
    expect([...some.keys()]).toEqual([String(sub._id)]);
  });

  it('finds files by part of the name, ignoring case, treating % and . as plain characters', async () => {
    const hits = await same(() => files.searchFiles('MODA', 100)) as { items: Loose[]; total: number };
    expect(hits.items.map(i => i.name)).toEqual(['Moda 2026 brochure']);
    const percent = await same(() => files.searchFiles('100%', 100)) as { items: Loose[]; total: number };
    expect(percent.items.map(i => i.name)).toEqual(['Care guide 100% quartz']);
    expect((await same(() => files.searchFiles('%', 100)) as { total: number }).total).toBe(1);
    expect((await same(() => files.searchFiles('.', 100)) as { total: number }).total).toBe(0);
    expect((await same(() => files.searchFiles('2026', 100)) as { total: number }).total).toBe(1); // a folder named 2026 is not a hit
    const capped = await same(() => files.searchFiles('e', 1)) as { items: Loose[]; total: number };
    expect(capped.items).toHaveLength(1);
    expect(capped.total).toBeGreaterThan(1);
  });

  it('pins, lists pinned newest pin first, and unpins', async () => {
    const [a, b] = ((await t.on('mongo', () => files.itemsIn(String(sub._id)))) as Loose[]);
    await same(() => files.updateResource(String(a._id), { pinned: true, pinnedAt: '2026-11-21T09:00:00.000', pinnedBy: dana }));
    await same(() => files.updateResource(String(b._id), { pinned: true, pinnedAt: '2026-11-22T09:00:00.000', pinnedBy: dana }));
    const pins = await same(() => files.pinnedFiles(200)) as Loose[];
    expect(pins.map(p => p._id)).toEqual([String(b._id), String(a._id)]);
    await same(() => files.updateResource(String(b._id), { pinned: false, pinnedAt: undefined, pinnedBy: undefined }));
    expect(((await same(() => files.pinnedFiles(200))) as Loose[]).map(p => p._id)).toEqual([String(a._id)]);
  });

  it('lists recent files by when they last changed, not folders', async () => {
    const recent = await same(() => files.recentFiles(25)) as Loose[];
    expect(recent.every(r => !r.isFolder)).toBe(true);
    expect(recent[0].name).toBe('Moda 2026 brochure'); // updatedAt 2026-11-20 beats every createdAt in November 10
    expect((await same(() => files.recentFiles(2))) as Loose[]).toHaveLength(2);
  });

  it('counts what is under a folder at any depth, and takes the removed contents with it', async () => {
    const under = await same(() => files.subtreeOf(String(top._id)), v => ({ folders: (v as Loose).folders.length, files: (v as Loose).files.map((f: Loose) => f.content).sort() })) as { folders: string[]; files: { content: string }[] };
    expect(under.folders).toEqual([String(sub._id)]);
    expect(under.files).toHaveLength(3);
    expect(await same(() => files.subtreeOf('0'.repeat(24)))).toEqual({ folders: [], files: [] });
    const removed = await same(() => files.removeResourceTree(String(top._id)), v => [...(v as string[])].sort()) as string[];
    expect(removed).toHaveLength(3);
    await same(() => files.removeResourceTree(String(other._id)));
  });
});

describe('Team Files places', () => {
  const doc = (name: string, parentId: string | null) => ({ name, type: 'file', content: `/uploads/resources/${name}.pdf`, contentType: 'application/pdf', isFolder: false, parentId, thumbnail: '', uploadedBy: dana, createdAt: at(name), pinned: true, pinnedAt: at(`pin ${name}`) });
  let sea: Loose, spo: Loose;

  it('stores a top-level folder’s place and lists it with the folders', async () => {
    sea = await same(() => files.createResource({ ...folder('Seattle'), scope: 'location:Seattle' })) as Loose;
    spo = await same(() => files.createResource({ ...folder('Spokane'), scope: 'location:Spokane' })) as Loose;
    await same(() => files.createResource({ ...folder('Nation Wide'), scope: 'nationwide' }));
    expect(sea.scope).toBe('location:Seattle');
    const all = await same(() => files.folders(), v => (v as Loose[]).map(f => [f.name, f.scope]).sort()) as Loose[];
    expect(all.find(f => f.name === 'Seattle')!.scope).toBe('location:Seattle');
    expect(all.find(f => f.name === 'Forms')?.scope ?? '').toBe(''); // older folders are general
  });

  it('limits search, Pinned and Recent to the readable folders (and the top), the same on both', async () => {
    await same(() => files.createResource(doc('Seattle price doc', String(sea._id))));
    await same(() => files.createResource(doc('Spokane price doc', String(spo._id))));
    await same(() => files.createResource(doc('Loose price doc', null)));
    const names = (v: unknown) => (v as { items?: Loose[] }).items?.map(i => i.name).sort() ?? (v as Loose[]).map(i => i.name).sort();
    const mine = [String(sea._id)];
    expect(names(await same(() => files.searchFiles('price doc', 100, mine)))).toEqual(['Loose price doc', 'Seattle price doc']);
    expect((await same(() => files.searchFiles('price doc', 100, mine)) as { total: number }).total).toBe(2); // the total never counts what is hidden
    expect(names(await same(() => files.searchFiles('price doc', 100, null)))).toEqual(['Loose price doc', 'Seattle price doc', 'Spokane price doc']);
    expect(names(await same(() => files.searchFiles('price doc', 100, [])))).toEqual(['Loose price doc']);
    expect(names(await same(() => files.pinnedFiles(200, mine)))).not.toContain('Spokane price doc');
    expect(names(await same(() => files.pinnedFiles(200, mine)))).toContain('Seattle price doc');
    expect(names(await same(() => files.recentFiles(25, mine)))).not.toContain('Spokane price doc');
    expect(names(await same(() => files.recentFiles(25, null)))).toContain('Spokane price doc');
  });
});
