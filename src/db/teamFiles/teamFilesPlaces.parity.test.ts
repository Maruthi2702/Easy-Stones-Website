/**
 * Team Files by place, through the real routers, MongoDB then Postgres (the live one), answers and stored rows equal:
 * a location's staff see Nation Wide and their own folder, change files only in their own folder, and can't read,
 * search, pin or reach into another location's, including through the old Dashboard addresses.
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
import createTeamFilesRouter, { createLegacyTeamFilesRouter } from '../../routes/teamFiles.ts';
import { ensureTeamFileRoots } from '../../services/teamFileRoots.ts';
import * as files from './index.ts';
import type { Loose } from '../../types/records.ts';

vi.setConfig({ testTimeout: 90_000 });
const ids = vi.hoisted(() => ({ made: [] as string[], used: 0 }));
vi.mock('../ids.ts', async original => {
  const real = await original<typeof import('../ids.ts')>();
  return { ...real, newId: () => { ids.made[ids.used] ??= real.newId(); return ids.made[ids.used++]; } };
});

const U = () => new mongoose.Types.ObjectId().toHexString();
const SEA = { _id: U(), permissions: ['view_team_files', 'manage_local_team_files'], assignedLocations: ['Seattle'], location: 'Seattle' };
const SEA_VIEW = { _id: U(), permissions: ['view_team_files'], assignedLocations: ['Seattle'] };
const SPO = { _id: U(), permissions: ['view_team_files', 'manage_local_team_files'], assignedLocations: ['Spokane'] };
const BOSS = { _id: U(), permissions: ['view_team_files', 'manage_team_files', 'manage_local_team_files'], assignedLocations: ['*'] };
const ROVER = { _id: U(), permissions: ['view_team_files', 'manage_local_team_files'], assignedLocations: ['*'] };
const as = (user: Loose) => ({ 'x-test-user': JSON.stringify(user) });
const api = (p = '') => `/api/team-files${p}`;
let minute = 0;

let t: WriteParity;
let app: express.Express;
let publicDir: string;

beforeAll(async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-files-places-'));
  t = await openWriteParity(async db => {
    await db.collection('roles').insertOne({ _id: new mongoose.Types.ObjectId(), name: 'staff', displayName: 'Staff', permissions: [] });
    await db.collection('users').insertMany([SEA, SPO, BOSS].map((u, i) => ({ _id: new mongoose.Types.ObjectId(u._id), username: `u${i}`, password: 'x', role: 'staff', email: `u${i}@x.test`, displayName: `User ${i}`, isActive: true })));
  }, 'DB_SMALL');
  app = express();
  app.use(express.json());
  const deps = {
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); req.userId = req.user._id; next(); },
    upload: multer({ storage: multer.memoryStorage() }).single('file'),
    uploadFile: async () => ({ url: 'https://files.example.test/x.webp' }),
    publicDir,
    getNowLocalISO: () => new Date().toISOString().replace('Z', '')
  };
  app.use(api(), createTeamFilesRouter(deps));
  app.use('/api/sales-dashboard', createLegacyTeamFilesRouter(deps));
}, 240000);

afterAll(async () => { vi.restoreAllMocks(); await t?.close(); fs.rmSync(publicDir, { recursive: true, force: true }); });

async function same(user: Loose, send: (a: ReturnType<typeof request>) => request.Test) {
  ids.made.length = 0;
  const at = new Date(Date.UTC(2026, 10, 10, 17, minute++, 0));
  const { mongo, postgres } = await t.both(async () => { ids.used = 0; const r = await send(request(app)).set(as(user)); return { status: r.status, body: r.body }; }, at);
  expect(postgres.status).toBe(mongo.status);
  expect(normalize(postgres.body)).toEqual(normalize(mongo.body));
  expect(await t.differences()).toEqual([]);
  return mongo;
}
const names = (items: Loose[]) => items.map(i => i.name).sort();
let nw = '', sea = '', spo = '', seaFile = '', spoFile = '';

describe('Team Files by place', () => {
  it('makes Nation Wide and one folder per location, once, and never duplicates them', async () => {
    ids.made.length = 0;
    const { mongo, postgres } = await t.both(async () => { ids.used = 0; return [await ensureTeamFileRoots(['Seattle', 'Spokane'], '2026-11-10T17:00:00.000'), await ensureTeamFileRoots(['Seattle', 'Spokane'], '2026-11-10T17:00:00.000')]; });
    expect(postgres).toEqual(mongo);
    expect(mongo).toEqual([['Nation Wide', 'Seattle', 'Spokane'], []]);
    expect(await t.differences()).toEqual([]);
    const top = (await same(BOSS, a => a.get(api()))).body;
    nw = top.items.find((i: Loose) => i.name === 'Nation Wide')._id;
    sea = top.items.find((i: Loose) => i.name === 'Seattle')._id;
    spo = top.items.find((i: Loose) => i.name === 'Spokane')._id;
  });

  it('shows a location Nation Wide and its own folder only, in the top list, the tree and by id', async () => {
    expect(names((await same(SEA, a => a.get(api()))).body.items)).toEqual(['Nation Wide', 'Seattle']);
    expect(names((await same(BOSS, a => a.get(api()))).body.items)).toEqual(['Nation Wide', 'Seattle', 'Spokane']);
    expect(names((await same(SEA, a => a.get(api('/tree')))).body.folders)).toEqual(['Nation Wide', 'Seattle']);
    const hidden = await same(SEA, a => a.get(api(`?folder=${spo}`)));
    expect(hidden.status).toBe(404);
    expect(hidden.body.folderGone).toBe(true);
    expect((await same(SEA, a => a.get(api(`/${spo}`)))).status).toBe(404);
    expect(names((await same(ROVER, a => a.get(api()))).body.items)).toEqual(['Nation Wide', 'Seattle', 'Spokane']); // an all-locations login reads every folder
  });

  it('lets a location change only its own folder: add, make folders, rename, replace, pin, delete', async () => {
    const mine = await same(SEA, a => a.post(api()).field('name', 'Seattle price list').field('parentId', sea).attach('file', Buffer.from('%PDF-1.4 seattle'), { filename: 'a.pdf', contentType: 'application/pdf' }));
    expect(mine.status).toBe(201);
    seaFile = mine.body._id;
    const sub = await same(SEA, a => a.post(api('/folders')).send({ name: 'Installers', parentId: sea }));
    expect(sub.status).toBe(201);
    expect(sub.body.scope ?? '').toBe(''); // only a top-level folder carries a place
    expect((await same(SEA, a => a.patch(api(`/${seaFile}`)).send({ name: 'Seattle price list 2026' }))).status).toBe(200);
    expect((await same(SEA, a => a.patch(api(`/${seaFile}`)).send({ pinned: true }))).status).toBe(200);
    expect((await same(SEA, a => a.put(api(`/${seaFile}`)).attach('file', Buffer.from('%PDF-1.4 newer seattle'), { filename: 'b.pdf', contentType: 'application/pdf' }))).status).toBe(200);
  });

  it('refuses a location anywhere else: another location, Nation Wide, the top, and says why', async () => {
    const other = await same(SEA, a => a.post(api()).field('name', 'x').field('kind', 'link').field('url', 'https://x.test').field('parentId', spo));
    expect(other.status).toBe(403);
    expect(other.body.message).toBe('Only people at Spokane can change files in this folder.');
    const wide = await same(SEA, a => a.post(api('/folders')).send({ name: 'Nope', parentId: nw }));
    expect(wide.status).toBe(403);
    expect(wide.body.message).toBe('Only people with Manage Team Files can change files here.');
    expect((await same(SEA, a => a.post(api('/folders')).send({ name: 'Nope' }))).status).toBe(403);
    expect((await same(SEA_VIEW, a => a.post(api('/folders')).send({ name: 'Nope', parentId: sea }))).status).toBe(403);
  });

  it('lets Manage change every folder, and an all-locations Manage own location change every location but not Nation Wide', async () => {
    spoFile = (await same(BOSS, a => a.post(api()).field('name', 'Spokane price list').field('parentId', spo).attach('file', Buffer.from('%PDF-1.4 spokane'), { filename: 'c.pdf', contentType: 'application/pdf' }))).body._id;
    expect((await same(BOSS, a => a.post(api()).field('name', 'Company price list').field('kind', 'link').field('url', 'https://x.test/all').field('parentId', nw))).status).toBe(201);
    expect((await same(ROVER, a => a.post(api('/folders')).send({ name: 'Rover made', parentId: spo }))).status).toBe(201);
    expect((await same(ROVER, a => a.post(api('/folders')).send({ name: 'Nope', parentId: nw }))).status).toBe(403);
    await same(BOSS, a => a.patch(api(`/${spoFile}`)).send({ pinned: true }));
  });

  it('keeps another location’s files out of search, Pinned, Recent and the file itself', async () => {
    const hits = (await same(SEA, a => a.get(api('/search?q=price list')))).body;
    expect(names(hits.items)).toEqual(['Company price list', 'Seattle price list 2026']);
    expect(hits.total).toBe(2);
    expect(names((await same(BOSS, a => a.get(api('/search?q=price list')))).body.items)).toEqual(['Company price list', 'Seattle price list 2026', 'Spokane price list']);
    expect(names((await same(SEA, a => a.get(api('/pinned')))).body.items)).toEqual(['Seattle price list 2026']);
    expect(names((await same(SPO, a => a.get(api('/pinned')))).body.items)).toEqual(['Spokane price list']);
    expect(names((await same(SEA, a => a.get(api('/recent')))).body.items)).not.toContain('Spokane price list');
    expect((await same(SEA, a => a.get(api(`/${spoFile}`)))).status).toBe(404);
    expect((await same(SEA, a => a.get(api(`/${seaFile}`)))).status).toBe(200);
    expect((await same(SPO, a => a.get(api(`/${seaFile}`)))).status).toBe(404);
  });

  it('moves between places only where both are changeable', async () => {
    expect((await same(SEA, a => a.patch(api(`/${seaFile}`)).send({ parentId: nw }))).status).toBe(403);
    expect((await same(SEA, a => a.patch(api(`/${seaFile}`)).send({ parentId: spo }))).status).toBe(403);
    expect((await same(SEA, a => a.patch(api(`/${spoFile}`)).send({ parentId: sea }))).status).toBe(403); // can't take another location's file out
    expect((await same(BOSS, a => a.patch(api(`/${spoFile}`)).send({ parentId: nw }))).body.parentId).toBe(nw);
  });

  it('never renames, moves or deletes a built-in folder, for anyone', async () => {
    expect((await same(BOSS, a => a.patch(api(`/${sea}`)).send({ name: 'Renamed' }))).status).toBe(400);
    expect((await same(BOSS, a => a.patch(api(`/${sea}`)).send({ parentId: nw }))).status).toBe(400);
    expect((await same(BOSS, a => a.delete(api(`/${nw}`)))).body.message).toBe('That folder is built in. It can’t be renamed, moved or deleted.');
    expect((await same(SEA, a => a.delete(api(`/${sea}`)))).status).toBe(403);
    expect((await same(SEA, a => a.get(api(`/${sea}/delete-summary`)))).status).toBe(403);
  });

  it('applies the same rules through the old Dashboard addresses', async () => {
    const stays = (await same(BOSS, a => a.post(api()).field('name', 'Spokane only').field('parentId', spo).attach('file', Buffer.from('%PDF-1.4 only'), { filename: 'd.pdf', contentType: 'application/pdf' }))).body._id;
    expect((await same(SEA, a => a.get(`/api/sales-dashboard/resources?parentId=${spo}`))).body).toEqual([]);
    expect(names((await same(SEA, a => a.get('/api/sales-dashboard/resources'))).body)).toEqual(['Nation Wide', 'Seattle']);
    expect((await same(SEA, a => a.get(`/api/sales-dashboard/resources/${stays}`))).status).toBe(404);
    expect((await same(SEA, a => a.delete(`/api/sales-dashboard/resources/${stays}`))).status).toBe(403);
    expect((await same(SEA, a => a.post('/api/sales-dashboard/upload').field('name', 'Sneaky').field('type', 'link').field('content', 'https://x.test').field('parentId', spo))).status).toBe(403);
    expect((await same(SEA, a => a.delete(`/api/sales-dashboard/resources/${seaFile}`))).status).toBe(200);
  });

  it('deletes a folder with its files inside a location’s own folder, but nobody else’s', async () => {
    const installers = (await same(SEA, a => a.get(api(`?folder=${sea}`)))).body.items.find((i: Loose) => i.name === 'Installers')._id;
    expect((await same(SPO, a => a.delete(api(`/${installers}`)))).status).toBe(403);
    expect((await same(SEA, a => a.delete(api(`/${installers}`)))).status).toBe(200);
  });

  it('lets a login with View only read their places and change nothing', async () => {
    expect(names((await same(SEA_VIEW, a => a.get(api()))).body.items)).toEqual(['Nation Wide', 'Seattle']);
    expect((await same(SEA_VIEW, a => a.get(api(`?folder=${sea}`)))).body.canWrite).toBe(false);
    expect((await same(SEA, a => a.get(api(`?folder=${sea}`)))).body.canWrite).toBe(true);
    expect((await same(SEA, a => a.get(api(`?folder=${nw}`)))).body.canWrite).toBe(false);
  });
});

// The data layer, directly: a Mongo record saved before places existed reads as a general folder.
describe('older folders', () => {
  it('read as general (no place) on both', async () => {
    const made = await t.on('mongo', () => files.createResource({ name: 'Old folder', type: 'folder', content: '', contentType: 'x', isFolder: true, parentId: null, thumbnail: '', createdAt: '2026-10-01T09:00:00.000' })) as Loose;
    expect(made.scope ?? '').toBe('');
  });
});
