/**
 * Team Files, the whole job a person does there, through the real router: every request run on MongoDB, then on
 * Postgres (the live database), must answer the same and leave the same rows behind.
 *
 *   set up folders → upload a PDF, a photo and a link → browse → rename → pin → move → search → recent
 *   → replace a file → delete a folder with everything in it → the shared link to it says it's gone
 *
 * Permissions ride along: a View-only login reads everything and writes nothing.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import express from 'express';
import multer from 'multer';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openWriteParity, type WriteParity } from '../customers/writes/writeParity.ts';
import { normalize } from '../customers/parity.ts';
import '../../models/User.ts';
import createTeamFilesRouter from '../../routes/teamFiles.ts';
import type { Loose } from '../../types/records.ts';

// Every step compares the whole copy; on a busy machine that passes 5 seconds.
vi.setConfig({ testTimeout: 90_000 });

const ids = vi.hoisted(() => ({ made: [] as string[], used: 0 }));
vi.mock('../ids.ts', async original => {
  const real = await original<typeof import('../ids.ts')>();
  return { ...real, newId: () => { ids.made[ids.used] ??= real.newId(); return ids.made[ids.used++]; } };
});

const KRISH = new mongoose.Types.ObjectId().toHexString();
const DANA = new mongoose.Types.ObjectId().toHexString();
const MANAGER = { _id: KRISH, permissions: ['view_team_files', 'manage_team_files'] };
const VIEWER = { _id: DANA, permissions: ['view_team_files'] };
const NOBODY = { _id: DANA, permissions: ['view_dashboard'] };
const as = (user: Loose) => ({ 'x-test-user': JSON.stringify(user) });
const api = (p = '') => `/api/team-files${p}`;
/** Each step happens a minute after the last, so Modified and Recent have an order to follow. */
let minute = 0;
const nextTime = () => new Date(Date.UTC(2026, 10, 10, 17, minute++, 0));

let t: WriteParity;
let app: express.Express;
let publicDir: string;

beforeAll(async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // a stored file's name has a random part; both runs must pick the same
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-files-flow-'));
  t = await openWriteParity(async db => {
    await db.collection('roles').insertOne({ _id: new mongoose.Types.ObjectId(), name: 'staff', displayName: 'Staff', permissions: [] });
    await db.collection('users').insertMany([
      { _id: new mongoose.Types.ObjectId(KRISH), username: 'krish', password: 'x', role: 'staff', email: 'k@x.test', displayName: 'Krish', isActive: true },
      { _id: new mongoose.Types.ObjectId(DANA), username: 'dana', password: 'x', role: 'staff', email: 'd@x.test', displayName: 'Dana', isActive: true }
    ]);
  }, 'DB_SMALL');
  app = express();
  app.use(express.json());
  app.use(api(), createTeamFilesRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); req.userId = req.user._id; next(); },
    upload: multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } }).single('file'),
    uploadFile: async () => ({ url: 'https://files.example.test/Resources/res_photo.webp' }),
    publicDir,
    getNowLocalISO: () => new Date().toISOString().replace('Z', '')
  }));
}, 240000);

afterAll(async () => {
  vi.restoreAllMocks();
  await t?.close();
  fs.rmSync(publicDir, { recursive: true, force: true });
});

async function same(user: Loose, send: (a: ReturnType<typeof request>) => request.Test) {
  ids.made.length = 0;
  const at = nextTime();
  const { mongo, postgres } = await t.both(async () => { ids.used = 0; const r = await send(request(app)).set(as(user)); return { status: r.status, body: r.body }; }, at);
  expect(postgres.status).toBe(mongo.status);
  expect(normalize(postgres.body)).toEqual(normalize(mongo.body));
  expect(await t.differences()).toEqual([]);
  return mongo;
}

const names = (items: Loose[]) => items.map(i => i.name);
let price = '', y2026 = '', brochures = '', pdf = '', photo = '', book = '';

describe('Team Files, start to finish', () => {
  it('lets a Manage login set up folders and refuses View-only and Dashboard-only logins', async () => {
    expect((await same(VIEWER, a => a.post(api('/folders')).send({ name: 'Nope' }))).status).toBe(403);
    expect((await same(NOBODY, a => a.get(api()))).status).toBe(403);
    price = (await same(MANAGER, a => a.post(api('/folders')).send({ name: 'Price lists' }))).body._id;
    y2026 = (await same(MANAGER, a => a.post(api('/folders')).send({ name: '2026', parentId: price }))).body._id;
    brochures = (await same(MANAGER, a => a.post(api('/folders')).send({ name: 'Brochures' }))).body._id;
    expect((await same(MANAGER, a => a.post(api('/folders')).send({ name: 'x', parentId: '0'.repeat(24) }))).body.folderGone).toBe(true);
    expect((await same(MANAGER, a => a.post(api('/folders')).send({ name: '   ' }))).status).toBe(400);
  });

  it('uploads a PDF, a photo and a link, recording their sizes and who added them', async () => {
    const made = await same(MANAGER, a => a.post(api()).field('name', 'Fabricator price list').field('parentId', price).attach('file', Buffer.from('%PDF-1.4 fake price list'), { filename: 'list.pdf', contentType: 'application/pdf' }));
    expect(made.status).toBe(201);
    expect(made.body.size).toBe(24);
    expect(made.body.uploadedByName).toBe('Krish');
    pdf = made.body._id;
    photo = (await same(MANAGER, a => a.post(api()).field('name', 'Moda price card').field('parentId', price).attach('file', Buffer.from('not really a jpeg'), { filename: 'card.jpg', contentType: 'image/jpeg' }))).body._id;
    book = (await same(MANAGER, a => a.post(api()).field('name', 'StoneProfits price book').field('kind', 'link').field('url', 'https://stoneprofits.example.test/book').field('parentId', price))).body._id;
    expect((await same(MANAGER, a => a.post(api()).field('name', 'Bad link').field('kind', 'link').field('url', 'javascript:alert(1)'))).status).toBe(400);
    expect((await same(MANAGER, a => a.post(api()).field('name', 'No file'))).status).toBe(400);
  });

  it('browses: a folder shows its trail, its items (folders first) and counts; the tree counts every folder', async () => {
    const top = (await same(VIEWER, a => a.get(api()))).body;
    expect(names(top.items)).toEqual(['Brochures', 'Price lists']);
    const inside = (await same(VIEWER, a => a.get(api(`?folder=${price}`)))).body;
    expect(inside.path).toEqual([{ id: price, name: 'Price lists' }]);
    expect(names(inside.items)).toEqual(['2026', 'StoneProfits price book', 'Moda price card', 'Fabricator price list']);
    expect(inside.items.every((i: Loose) => i.content === undefined)).toBe(true);
    const tree = (await same(VIEWER, a => a.get(api('/tree')))).body;
    expect(tree.folders.find((f: Loose) => f._id === price).files).toBe(3);
    expect(tree.folders.find((f: Loose) => f._id === brochures).files).toBe(0);
    const one = (await same(VIEWER, a => a.get(api(`/${pdf}`)))).body;
    expect(one.content).toMatch(/^\/uploads\/resources\/list_/);
  });

  it('renames, and shows who changed it and when, without touching who added it', async () => {
    const renamed = (await same(MANAGER, a => a.patch(api(`/${pdf}`)).send({ name: '  Fabricator   price list, NW  ' }))).body;
    expect(renamed.name).toBe('Fabricator price list, NW');
    expect(renamed.uploadedByName).toBe('Krish');
    expect(renamed.updatedByName).toBe('Krish');
    expect(renamed.updatedAt).toBeTruthy();
    expect((await same(MANAGER, a => a.patch(api(`/${pdf}`)).send({ name: '' }))).status).toBe(400);
    expect((await same(VIEWER, a => a.patch(api(`/${pdf}`)).send({ name: 'sneaky' }))).status).toBe(403);
  });

  it('pins for the whole team without counting as a change, and unpins', async () => {
    const before = (await same(VIEWER, a => a.get(api(`/${photo}`)))).body;
    const pinned = (await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ pinned: true }))).body;
    expect(pinned.pinned).toBe(true);
    expect(pinned.updatedAt).toBe(before.updatedAt);
    expect((await same(VIEWER, a => a.get(api('/pinned')))).body.items.map((i: Loose) => i.name)).toEqual(['Moda price card']);
    expect((await same(MANAGER, a => a.patch(api(`/${y2026}`)).send({ pinned: true }))).status).toBe(400); // a folder can't be pinned
    await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ pinned: false }));
    expect((await same(VIEWER, a => a.get(api('/pinned')))).body.items).toEqual([]);
  });

  it('moves into a folder, never into itself or its own folders', async () => {
    const moved = (await same(MANAGER, a => a.patch(api(`/${pdf}`)).send({ parentId: y2026 }))).body;
    expect(moved.parentId).toBe(y2026);
    expect((await same(MANAGER, a => a.patch(api(`/${price}`)).send({ parentId: y2026 }))).status).toBe(400);
    expect((await same(MANAGER, a => a.patch(api(`/${price}`)).send({ parentId: price }))).status).toBe(400);
    expect((await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ parentId: '0'.repeat(24) }))).status).toBe(400);
    expect((await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ parentId: brochures }))).body.parentId).toBe(brochures);
    expect((await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ parentId: null }))).body.parentId).toBeNull();
    await same(MANAGER, a => a.patch(api(`/${photo}`)).send({ parentId: price }));
  });

  it('finds files in every folder by part of the name, each with the folders it sits in', async () => {
    const hits = (await same(VIEWER, a => a.get(api('/search?q=PRICE')))).body;
    expect(hits.total).toBe(3);
    const list = hits.items.find((i: Loose) => i._id === pdf);
    expect(list.path.map((c: Loose) => c.name)).toEqual(['Price lists', '2026']);
    expect((await same(VIEWER, a => a.get(api('/search?q=%25')))).body.total).toBe(0);
    expect((await same(VIEWER, a => a.get(api('/search?q=')))).body).toEqual({ items: [], total: 0 });
  });

  it('lists recent files by their last change, a move counting as one', async () => {
    const recent = (await same(VIEWER, a => a.get(api('/recent')))).body.items;
    expect(recent.map((i: Loose) => i.name)).toEqual(['Moda price card', 'Fabricator price list, NW', 'StoneProfits price book']);
  });

  it('replaces a file or a link, keeping who first added it', async () => {
    const newer = Buffer.from('%PDF-1.4 a longer, newer price list');
    const swapped = (await same(MANAGER, a => a.put(api(`/${pdf}`)).attach('file', newer, { filename: 'list-v2.pdf', contentType: 'application/pdf' }))).body;
    expect(swapped.size).toBe(newer.length);
    expect(swapped.uploadedByName).toBe('Krish');
    expect((await same(MANAGER, a => a.put(api(`/${book}`)).send({ url: 'https://stoneprofits.example.test/book-2027' }))).body.content).toBe('https://stoneprofits.example.test/book-2027');
    expect((await same(MANAGER, a => a.put(api(`/${book}`)).send({ url: 'ftp://nope' }))).status).toBe(400);
    expect((await same(MANAGER, a => a.put(api(`/${price}`)).attach('file', Buffer.from('x'), 'x.pdf'))).status).toBe(400);
  });

  it('counts what a folder delete would take, then deletes it all', async () => {
    expect((await same(VIEWER, a => a.get(api(`/${price}/delete-summary`)))).status).toBe(403);
    expect((await same(MANAGER, a => a.get(api(`/${price}/delete-summary`)))).body).toEqual({ folders: 1, files: 3 });
    expect((await same(VIEWER, a => a.delete(api(`/${price}`)))).status).toBe(403);
    expect((await same(MANAGER, a => a.delete(api(`/${price}`)))).body).toEqual({ deleted: true, folders: 1, files: 3 });
    expect(names((await same(VIEWER, a => a.get(api()))).body.items)).toEqual(['Brochures']);
    expect((await same(VIEWER, a => a.get(api('/search?q=price')))).body.total).toBe(0);
  });

  it('answers a link to a deleted folder or file with "gone", not an error', async () => {
    const gone = (await same(VIEWER, a => a.get(api(`?folder=${price}`))));
    expect(gone.status).toBe(404);
    expect(gone.body.folderGone).toBe(true);
    expect((await same(VIEWER, a => a.get(api(`/${pdf}`)))).status).toBe(404);
    expect((await same(MANAGER, a => a.delete(api(`/${pdf}`)))).status).toBe(404);
  });
});
