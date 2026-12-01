import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import type { ReceiptScanner, ReceiptSource } from '../services/receiptScan.ts';

vi.mock('../db/cardReceipts/index.ts', () => ({
  listCategories: async () => [
    { _id: 'a', name: 'fuel', label: 'Fuel', active: true },
    { _id: 'b', name: 'old_one', label: 'Old one', active: false }
  ]
}));

const { default: createCardReceiptScanRouter } = await import('./cardReceiptScan.ts');

const CDN = 'https://d111.cloudfront.net';
process.env.FILES_CDN_URL = CDN;

const scanned = vi.fn();
const fakeScanner = (result: Awaited<ReturnType<ReceiptScanner['scan']>>): ReceiptScanner => ({
  model: 'test',
  scan: async (source: ReceiptSource | readonly ReceiptSource[], opts) => { scanned(source, opts); return result; }
});
const READ = { isReceipt: true, date: '2026-11-18', merchant: 'Chevron', totalCents: 6497, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: 'fuel' };

const PRIV = 'img_1700000000000_0123456789abcdef01234567.webp';
const privateFiles = new Map<string, { body: Buffer; contentType: string; metadata: Record<string, string> }>();
const fakeStore = { backend: 's3', get: async (key: string) => privateFiles.get(key) ?? null } as never;

function appWith(scanner: ReceiptScanner | null, permissions = ['use_card_receipts']) {
  const app = express();
  app.use(express.json());
  const authenticate = (req: Request, _res: Response, next: NextFunction) => { (req as Request & { user: unknown }).user = { id: 'u1', permissions }; next(); };
  app.use('/api/card-receipts', createCardReceiptScanRouter({ authenticate, scanner, fileStore: () => fakeStore }));
  return app;
}

describe('POST /api/card-receipts/scan', () => {
  beforeEach(() => scanned.mockReset());

  it('reads a stored photo and answers what was read', async () => {
    const res = await request(appWith(fakeScanner({ ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' })))
      .post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/r1.jpg` });
    expect(res.status).toBe(200);
    expect(res.body.scan).toEqual(READ);
    const [source, opts] = scanned.mock.calls[0];
    expect(source).toEqual({ url: `${CDN}/CardReceipts/r1.jpg`, pdf: false });
    expect(opts.categories.map((c: { name: string }) => c.name)).toEqual(['fuel', 'old_one']);
    expect(opts.categories[1].active).toBe(false);
  });

  it('sends a PDF as a document', async () => {
    await request(appWith(fakeScanner({ ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' })))
      .post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/invoice.pdf` });
    expect(scanned.mock.calls[0][0]).toEqual({ url: `${CDN}/CardReceipts/invoice.pdf`, pdf: true });
  });

  it('reads a private receipt as bytes, only for the person who uploaded it', async () => {
    privateFiles.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader: 'u1' } });
    const ok = await request(appWith(fakeScanner({ ok: true, scan: READ as never, usage: { input: 1, output: 1 }, model: 'test' })))
      .post('/api/card-receipts/scan').send({ url: `/api/card-receipts/files/${PRIV}` });
    expect(ok.status).toBe(200);
    expect(scanned.mock.calls[0][0]).toEqual({ data: Buffer.from('IMG').toString('base64'), mediaType: 'image/webp' });
    privateFiles.set(`private/CardReceipts/${PRIV}`, { body: Buffer.from('IMG'), contentType: 'image/webp', metadata: { uploader: 'someone-else' } });
    const no = await request(appWith(fakeScanner({ ok: true, scan: READ as never, usage: { input: 1, output: 1 }, model: 'test' })))
      .post('/api/card-receipts/scan').send({ url: `/api/card-receipts/files/${PRIV}` });
    expect(no.status).toBe(400);
  });

  describe('several files of one payment (2026-11-30)', () => {
    const ok = () => fakeScanner({ ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' });
    const PRIV2 = 'img_1700000000001_0123456789abcdef01234567.webp';
    const mine = (name: string, uploader = 'u1') => privateFiles.set(`private/CardReceipts/${name}`, { body: Buffer.from(name), contentType: 'image/webp', metadata: { uploader } });

    it('reads them together in one call, in the order sent, and drops a repeat', async () => {
      const a = `${CDN}/CardReceipts/page1.jpg`, b = `${CDN}/CardReceipts/page2.pdf`;
      const res = await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [a, b, a] });
      expect(res.status).toBe(200);
      expect(scanned).toHaveBeenCalledTimes(1);
      expect(scanned.mock.calls[0][0]).toEqual([{ url: a, pdf: false }, { url: b, pdf: true }]);
    });

    it('a list of one is read as one file, as before', async () => {
      await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [`${CDN}/CardReceipts/r1.jpg`] });
      expect(scanned.mock.calls[0][0]).toEqual({ url: `${CDN}/CardReceipts/r1.jpg`, pdf: false });
    });

    it('refuses the whole call when any file is not the caller’s own or not stored here', async () => {
      mine(PRIV); mine(PRIV2, 'someone-else');
      const other = await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [`/api/card-receipts/files/${PRIV}`, `/api/card-receipts/files/${PRIV2}`] });
      expect(other.status).toBe(400);
      const evil = await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [`${CDN}/CardReceipts/r1.jpg`, 'https://evil.example.com/r.jpg'] });
      expect(evil.status).toBe(400);
      expect(scanned).not.toHaveBeenCalled();
    });

    it('reads the caller’s own private files together as bytes', async () => {
      mine(PRIV); mine(PRIV2);
      const res = await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [`/api/card-receipts/files/${PRIV}`, `/api/card-receipts/files/${PRIV2}`] });
      expect(res.status).toBe(200);
      expect(scanned.mock.calls[0][0]).toEqual([
        { data: Buffer.from(PRIV).toString('base64'), mediaType: 'image/webp' }, { data: Buffer.from(PRIV2).toString('base64'), mediaType: 'image/webp' }
      ]);
    });

    it('takes five files at most, and an empty list is refused', async () => {
      const six = Array.from({ length: 6 }, (_, i) => `${CDN}/CardReceipts/p${i}.jpg`);
      expect((await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: six })).status).toBe(400);
      expect((await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: six.slice(0, 5) })).status).toBe(200);
      expect((await request(appWith(ok())).post('/api/card-receipts/scan').send({ urls: [] })).status).toBe(400);
    });
  });

  it('never reads a URL the app did not store', async () => {
    for (const url of ['https://evil.example.com/r.jpg', 'https://other.cloudfront.net/r.jpg', `${CDN}/Visits/visit.jpg`, `${CDN}/team-files/contract.pdf`, '', 42]) {
      const res = await request(appWith(fakeScanner({ ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' })))
        .post('/api/card-receipts/scan').send({ url });
      expect(res.status).toBe(400);
    }
    expect(scanned).not.toHaveBeenCalled();
  });

  it('needs the My receipts switch', async () => {
    const res = await request(appWith(fakeScanner({ ok: true, scan: READ, usage: { input: 1, output: 1 }, model: 'test' }), []))
      .post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/r1.jpg` });
    expect(res.status).toBe(403);
  });

  it('answers 503 when reading is not set up', async () => {
    const res = await request(appWith(null)).post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/r1.jpg` });
    expect(res.status).toBe(503);
  });

  it('answers 422 when the receipt could not be read, 502 when the call failed', async () => {
    const unreadable = await request(appWith(fakeScanner({ ok: false, reason: 'unreadable', message: 'Couldn’t read this receipt.' })))
      .post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/r1.jpg` });
    expect(unreadable.status).toBe(422);
    const failed = await request(appWith(fakeScanner({ ok: false, reason: 'failed', message: 'Couldn’t read this receipt right now.' })))
      .post('/api/card-receipts/scan').send({ url: `${CDN}/CardReceipts/r1.jpg` });
    expect(failed.status).toBe(502);
  });
});
