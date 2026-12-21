import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import type { ReceiptScanner, ReceiptSource } from '../services/receiptScan.ts';
import { MAX_SCAN_DATA_CHARS } from '../utils/receiptScan.ts';

// Read while it uploads (2026-12-21): POST /scan with { data }, and GET /scan/warm.

const listCategories = vi.fn(async () => [{ _id: 'a', name: 'fuel', label: 'Fuel', active: true }]);
vi.mock('../db/cardReceipts/index.ts', () => ({ listCategories: () => listCategories() }));

const { default: createCardReceiptScanRouter } = await import('./cardReceiptScan.ts');

const READ = { isReceipt: true, date: '2026-12-20', merchant: 'Chevron', totalCents: 6497, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel' };
const scanned = vi.fn();
const warmed = vi.fn();
const scanner = (withWarm = true): ReceiptScanner => ({
  model: 'test',
  ...(withWarm ? { warm: () => { warmed(); } } : {}),
  scan: async (source: ReceiptSource | readonly ReceiptSource[], opts) => { scanned(source, opts); return { ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' }; }
});
const noStore = () => ({ backend: 's3', get: async () => null }) as never;

function appWith(s: ReceiptScanner | null, permissions = ['use_card_receipts']) {
  const app = express();
  app.use(express.json({ limit: '30mb' }));
  const authenticate = (req: Request, _res: Response, next: NextFunction) => { (req as Request & { user: unknown }).user = { id: 'u1', permissions }; next(); };
  app.use('/api/card-receipts', createCardReceiptScanRouter({ authenticate, scanner: s, fileStore: noStore }));
  return app;
}

const JPEG = `data:image/jpeg;base64,${Buffer.from('fake jpeg bytes').toString('base64')}`;
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.7 rest').toString('base64')}`;

describe('POST /scan with the photo itself', () => {
  beforeEach(() => { scanned.mockReset(); warmed.mockReset(); listCategories.mockClear(); });

  it('reads a photo sent as a data URL, as bytes', async () => {
    const res = await request(appWith(scanner())).post('/api/card-receipts/scan').send({ data: JPEG });
    expect(res.status).toBe(200);
    expect(res.body.scan).toEqual(READ);
    expect(scanned.mock.calls[0][0]).toEqual({ data: Buffer.from('fake jpeg bytes').toString('base64'), mediaType: 'image/jpeg' });
  });

  it('reads a real PDF as a document source', async () => {
    const res = await request(appWith(scanner())).post('/api/card-receipts/scan').send({ data: PDF });
    expect(res.status).toBe(200);
    expect(scanned.mock.calls[0][0]).toEqual({ data: Buffer.from('%PDF-1.7 rest').toString('base64'), mediaType: 'application/pdf' });
  });

  it('refuses a file that says it is a PDF but is not one', async () => {
    const fake = `data:application/pdf;base64,${Buffer.from('<html>not a pdf').toString('base64')}`;
    const res = await request(appWith(scanner())).post('/api/card-receipts/scan').send({ data: fake });
    expect(res.status).toBe(400);
    expect(scanned).not.toHaveBeenCalled();
  });

  it('refuses anything that is not a photo or PDF data URL, or is too big, and reads nothing', async () => {
    const tooBig = `data:image/jpeg;base64,${'A'.repeat(MAX_SCAN_DATA_CHARS)}`;
    for (const data of ['', 42, null, 'https://evil.example.com/r.jpg', 'data:text/html;base64,PGh0bWw+', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,not base64!', 'data:image/jpeg,raw', tooBig]) {
      const res = await request(appWith(scanner())).post('/api/card-receipts/scan').send({ data });
      expect(res.status, String(data).slice(0, 40)).toBe(400);
    }
    expect(scanned).not.toHaveBeenCalled();
  });

  it('still needs the switch and the reader', async () => {
    expect((await request(appWith(scanner(), [])).post('/api/card-receipts/scan').send({ data: JPEG })).status).toBe(403);
    expect((await request(appWith(null)).post('/api/card-receipts/scan').send({ data: JPEG })).status).toBe(503);
    expect(scanned).not.toHaveBeenCalled();
  });
});

describe('GET /scan/warm', () => {
  beforeEach(() => { scanned.mockReset(); warmed.mockReset(); listCategories.mockClear(); });

  it('loads the AI client and the categories, reads nothing, answers 204', async () => {
    const res = await request(appWith(scanner())).get('/api/card-receipts/scan/warm');
    expect(res.status).toBe(204);
    expect(warmed).toHaveBeenCalledTimes(1);
    expect(listCategories).toHaveBeenCalledTimes(1);
    expect(scanned).not.toHaveBeenCalled();
  });

  it('answers 204 when reading is not set up, or the scanner has no warm-up', async () => {
    expect((await request(appWith(null)).get('/api/card-receipts/scan/warm')).status).toBe(204);
    expect((await request(appWith(scanner(false))).get('/api/card-receipts/scan/warm')).status).toBe(204);
    expect(warmed).not.toHaveBeenCalled();
  });

  it('answers 204 even when the database is not reachable (the reading will say so itself)', async () => {
    listCategories.mockRejectedValueOnce(new Error('down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await request(appWith(scanner())).get('/api/card-receipts/scan/warm')).status).toBe(204);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('needs the switch', async () => {
    expect((await request(appWith(scanner(), [])).get('/api/card-receipts/scan/warm')).status).toBe(403);
    expect(warmed).not.toHaveBeenCalled();
  });
});
