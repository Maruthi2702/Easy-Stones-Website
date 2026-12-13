import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import type { ReceiptScanner, ReceiptSource } from '../services/receiptScan.ts';

vi.mock('../db/cardReceipts/index.ts', () => ({
  listCategories: async () => [{ _id: 'a', name: 'fuel', label: '', active: true }]
}));
const { default: createCardReceiptScanRouter } = await import('./cardReceiptScan.ts');

const READ = { isReceipt: true, date: '2026-11-18', merchant: 'Chevron', totalCents: 6497, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel' };
const PRIV = 'img_1700000000000_0123456789abcdef01234567.webp';
const files = new Map<string, { body: Buffer; contentType: string; metadata: Record<string, string> }>();
const store = { backend: 's3', get: async (k: string) => files.get(k) ?? null } as never;
const seen = vi.fn();
const scanner: ReceiptScanner = { model: 't', scan: async (s: ReceiptSource | readonly ReceiptSource[], o) => { seen(s, o); return { ok: true, scan: READ as never, usage: { input: 1, output: 1 }, model: 't' }; } };

function appAs(user: unknown) {
  const app = express();
  app.use(express.json());
  const authenticate = (req: Request, _r: Response, next: NextFunction) => { if (user) (req as unknown as { user: unknown }).user = user; next(); };
  app.use('/api/card-receipts', createCardReceiptScanRouter({ authenticate, scanner, fileStore: () => store }));
  return app;
}
beforeEach(() => { seen.mockReset(); files.clear(); vi.spyOn(console, 'log').mockImplementation(() => {}); });

describe('scan route, other people and other files', () => {
  it('no signed-in user at all is refused', async () => {
    expect((await request(appAs(null)).post('/api/card-receipts/scan').send({ url: 'x' })).status).toBe(403);
  });
  it('a person who may only add for others may read; their category shows its name when it has no label', async () => {
    files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/png', metadata: { uploader: 'u7' } });
    const res = await request(appAs({ _id: 'u7', permissions: ['add_receipts_for_others'] })).post('/api/card-receipts/scan').send({ url: `/api/card-receipts/files/${PRIV}` });
    expect(res.status).toBe(200);
    expect(seen.mock.calls[0]![1].categories[0].label).toBe('fuel');
  });
  it('a person with no id at all cannot read someone else’s upload', async () => {
    files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/png', metadata: { uploader: 'u7' } });
    const res = await request(appAs({ permissions: ['use_card_receipts'] })).post('/api/card-receipts/scan').send({ url: `/api/card-receipts/files/${PRIV}` });
    expect(res.status).toBe(400);
  });
  it('a private file that is not a photo or PDF is turned away', async () => {
    files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('x'), contentType: 'text/plain', metadata: { uploader: 'u7' } });
    const res = await request(appAs({ id: 'u7', permissions: ['use_card_receipts'] })).post('/api/card-receipts/scan').send({ url: `/api/card-receipts/files/${PRIV}` });
    expect(res.status).toBe(422);
  });
  it('reads several files together as one payment', async () => {
    files.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'application/pdf', metadata: { uploader: 'u7' } });
    const res = await request(appAs({ id: 'u7', permissions: ['use_card_receipts'] })).post('/api/card-receipts/scan').send({ urls: [`/api/card-receipts/files/${PRIV}`, `/api/card-receipts/files/${PRIV}`] });
    expect(res.status).toBe(200);
    expect(Array.isArray(seen.mock.calls[0]![0])).toBe(false);
    expect((await request(appAs({ id: 'u7', permissions: ['use_card_receipts'] })).post('/api/card-receipts/scan').send({ urls: [] })).status).toBe(400);
  });
});
