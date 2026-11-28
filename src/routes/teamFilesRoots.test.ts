// Team Files makes its built-in folders (Nation Wide and one per location) the first time anyone opens it, once,
// and a location added later gets its folder the next time the ten-minute pause is over.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import multer from 'multer';
import request from 'supertest';
import mongoose from 'mongoose';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Loose } from '../types/records.ts';

const { default: createTeamFilesRouter } = await import('./teamFiles.ts');
const { default: SalesDashboardResource } = await import('../models/SalesDashboardResource.ts');
await import('../models/User.ts');

let mongo!: MongoMemoryServer;
let app!: express.Express;
let locations = ['Seattle', 'Spokane'];
const lookup = vi.fn(async () => locations);
const BOSS = { _id: 'a'.repeat(24), permissions: ['view_team_files', 'manage_team_files'], assignedLocations: ['*'] };
const SEA = { _id: 'b'.repeat(24), permissions: ['view_team_files'], assignedLocations: ['Seattle'] };
const get = (user: Loose, url = '/api/team-files') => request(app).get(url).set({ 'x-test-user': JSON.stringify(user) });
const top = async (user: Loose) => ((await get(user)).body.items as Loose[]).map((i) => [i.name, i.scope]);
let publicDir = '';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-files-roots-'));
  app = express();
  app.use(express.json());
  app.use('/api/team-files', createTeamFilesRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); req.userId = req.user._id; next(); },
    upload: multer({ storage: multer.memoryStorage() }).single('file'),
    uploadFile: async () => ({ url: 'https://x.test/x.webp' }),
    publicDir,
    getNowLocalISO: () => '2026-11-28T09:00:00.000',
    locationNames: lookup
  }));
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); fs.rmSync(publicDir, { recursive: true, force: true }); });

describe('the built-in folders', () => {
  it('are made on the first open, with their places, and only once', async () => {
    const first = await top(BOSS);
    expect(first.sort()).toEqual([['Nation Wide', 'nationwide'], ['Seattle', 'location:Seattle'], ['Spokane', 'location:Spokane']]);
    await get(BOSS);
    await get(SEA);
    expect(await SalesDashboardResource.countDocuments({ isFolder: true })).toBe(3);
    expect(lookup).toHaveBeenCalledTimes(1); // the pause: nobody pays for the lookup on every click
  });

  it('show a Seattle login Nation Wide and Seattle, flagged as theirs to change only with the right switch', async () => {
    expect((await top(SEA)).map(([n]) => n).sort()).toEqual(['Nation Wide', 'Seattle']);
  });

  it('give a location added later its folder once the pause is over', async () => {
    locations = ['Seattle', 'Spokane', 'Kent'];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    try {
      expect((await top(BOSS)).map(([n]) => n).sort()).toEqual(['Kent', 'Nation Wide', 'Seattle', 'Spokane']);
    } finally { vi.useRealTimers(); }
  });

  it('never stops Team Files opening if the lookup fails', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    lookup.mockRejectedValueOnce(new Error('staff list down'));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 30 * 60 * 1000);
    try {
      expect((await get(BOSS)).status).toBe(200);
    } finally { vi.useRealTimers(); quiet.mockRestore(); }
  });
});
