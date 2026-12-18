// GET /api/card-receipts/usual-categories (src/utils/merchantCategory.ts): each merchant's usual category for the caller, from their own
// finished receipts only. Against a throwaway in-memory MongoDB; the Postgres read has its own test in src/db/cardReceipts.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Loose } from '../types/records.ts';

const { default: createCardReceiptsRouter } = await import('./cardReceipts.ts');
const { CardExpense } = await import('../models/CardReceipts.ts');

let mongo!: MongoMemoryServer;
let app!: import('express').Express;
const oid = () => new mongoose.Types.ObjectId();
const REP = { id: oid().toString(), displayName: 'Rep One', role: 'sales_rep', permissions: ['use_card_receipts'] };
const OTHER = { id: oid().toString(), displayName: 'Rep Two', role: 'sales_rep', permissions: ['use_card_receipts'] };
const NOBODY = { id: oid().toString(), role: 'sales_rep', permissions: [] };

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/card-receipts', createCardReceiptsRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
    processBase64Image: async () => '', fileStore: () => null
  }));
}, 180000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });

const exp = (user: { id: string }, merchant: string, category: string, over: Loose = {}) => ({
  _id: oid(), userId: user.id, merchant, category, subcategory: '', date: '2026-11-05', month: '2026-11', cents: 1000, status: 'approved', voidedAt: null, history: [], ...over
});
beforeEach(async () => { await (CardExpense as Loose).collection.deleteMany({}); });
const get = (user: Loose) => request(app).get('/api/card-receipts/usual-categories').set('x-test-user', JSON.stringify(user));

describe('GET /usual-categories', () => {
  it('answers the caller\'s usual category per merchant, however the merchant was typed', async () => {
    await (CardExpense as Loose).collection.insertMany([
      exp(REP, 'Shell', 'fuel', { date: '2026-11-01' }), exp(REP, 'SHELL #1234', 'fuel', { date: '2026-11-02' }), exp(REP, 'Shell', 'meals', { date: '2026-11-03' }),
      exp(REP, 'Costco', 'supplies', { status: 'waiting' })
    ]);
    const res = await get(REP).expect(200);
    expect(res.body.usual).toEqual([
      { key: 'shell', category: 'fuel', subcategory: '', count: 3 },
      { key: 'costco', category: 'supplies', subcategory: '', count: 1 }
    ]);
  });

  it('counts only finished, unvoided receipts that have a category', async () => {
    await (CardExpense as Loose).collection.insertMany([
      exp(REP, 'Arco', 'fuel', { status: 'missing' }), exp(REP, 'Arco', 'fuel', { status: 'sent_back' }), exp(REP, 'Arco', 'fuel', { voidedAt: new Date() }),
      exp(REP, 'Arco', '', {}), exp(REP, 'Arco', 'fuel', {})
    ]);
    expect((await get(REP).expect(200)).body.usual).toEqual([{ key: 'arco', category: 'fuel', subcategory: '', count: 1 }]);
  });

  it('never reads another person\'s receipts', async () => {
    await (CardExpense as Loose).collection.insertMany([exp(OTHER, 'Shell', 'fuel'), exp(OTHER, 'Shell', 'fuel')]);
    expect((await get(REP).expect(200)).body.usual).toEqual([]);
  });

  it('is for people who can open Credit Card Receipts', async () => {
    await get(NOBODY).expect(403);
  });

  it('answers 500 with a plain message when the read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(CardExpense, 'find').mockImplementation((() => { throw new Error('down'); }) as never);
    const res = await get(REP).expect(500);
    expect(res.body.message).toMatch(/usual categories/);
    spy.mockRestore();
  });
});
