import type { Request, Response, NextFunction, RequestHandler } from 'express';
import express from 'express';
import * as db from '../db/cardReceipts/index.ts';
import { CARD_RECEIPTS, isReceiptFolderUrl, privateReceiptNameOf, PRIVATE_RECEIPT_KEY_PREFIX } from '../utils/cardReceipts.ts';
import { getFileStore, type FileStore } from '../services/fileStore.ts';
import rateLimit from 'express-rate-limit';
import { PostgresRateLimitStore } from '../services/rateLimitStore.ts';
import { isCloudinaryUrl, isFilesCdnUrl } from '../utils/fileUrls.ts';
import { isPdfSource } from '../utils/attachments.ts';
import type { ReceiptScanner, ReceiptSource } from '../services/receiptScan.ts';
import { MAX_SCAN_FILES, scanDataOf } from '../utils/receiptScan.ts';
import { isRealPdfDataUrl } from '../utils/receiptPdf.ts';

/**
 * Credit Card Receipts — reading a receipt (src/utils/receiptScan.ts for the rules).
 *
 *   POST /scan   { url } a receipt the caller just uploaded through /attachments, or { urls } up to
 *                5 files of one payment, read together (2026-11-30), or { data } the photo / small PDF the
 *                caller is uploading at the same moment, as a data URL (read while it uploads, 2026-12-21)
 *                → { scan } what was read (blank where nothing trustworthy), or
 *                  503 when reading isn't set up (no ANTHROPIC_API_KEY), 422 when it couldn't read it.
 *
 *   GET  /scan/warm  wakes the reader when Add receipt opens (the reading runs on its own function, which is
 *                usually asleep): loads the AI client and the category list, reads nothing, answers 204.
 *
 *   app.use('/api/card-receipts', createCardReceiptScanRouter({ authenticate, scanner }));
 *
 * Only files this app stored are read (never a URL someone types), or the bytes the caller sends themselves, and the
 * answer is only a suggestion: the form fills empty fields and the person checks them.
 */

type ReqUser = { permissions?: string[] };
const has = (req: Request, perm: string) => (((req as Request & { user?: ReqUser }).user || {}).permissions || []).includes(perm);
const todayOf = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

export default function createCardReceiptScanRouter({ authenticate, scanner, fileStore = getFileStore }: { authenticate: RequestHandler; scanner: ReceiptScanner | null; fileStore?: () => FileStore | null }) {
  const router = express.Router();
  const canUse = (req: Request, res: Response, next: NextFunction) =>
    (has(req, CARD_RECEIPTS.USE) || has(req, CARD_RECEIPTS.ADD_FOR_OTHERS) ? next() : res.status(403).json({ message: 'Access denied.' }));

  // Each read costs money: a person gets a burst and a day's worth, not an open tap.
  const perPerson = (req: Request) => String((req as Request & { user?: { id?: string; _id?: string } }).user?.id || (req as Request & { user?: { _id?: string } }).user?._id || 'anonymous');
  const burst = rateLimit({ windowMs: 10 * 60 * 1000, limit: 40, keyGenerator: perPerson, store: new PostgresRateLimitStore('receipt-scan-burst'), passOnStoreError: true, standardHeaders: true, legacyHeaders: false, validate: false, message: { message: 'Too many receipts at once. Wait a few minutes.' } });
  const daily = rateLimit({ windowMs: 24 * 60 * 60 * 1000, limit: 200, keyGenerator: perPerson, store: new PostgresRateLimitStore('receipt-scan-daily'), passOnStoreError: true, standardHeaders: true, legacyHeaders: false, validate: false, message: { message: 'Today’s reading limit is reached. Type the details instead.' } });

  const readIt = async (source: Parameters<ReceiptScanner['scan']>[0], res: Response) => {
    try {
      const categories = (await db.listCategories()).map((c) => ({ name: String(c.name), label: String(c.label || c.name), active: c.active !== false }));
      const started = Date.now();
      const result = await scanner!.scan(source, { categories, today: todayOf() });
      if (!result.ok) return res.status(result.reason === 'failed' ? 502 : 422).json({ message: result.message });
      // The time the model took is logged so the choice of RECEIPT_SCAN_MODEL can be checked against real use.
      console.log(`[receipt-scan] ${result.model} read ${Array.isArray(source) ? `${source.length} files together` : 'a receipt'} in ${Date.now() - started} ms (${result.usage.input} in / ${result.usage.output} out tokens)`);
      return res.json({ scan: result.scan });
    } catch (error) {
      console.error('[receipt-scan] route failed:', error);
      return res.status(500).json({ message: 'Couldn’t read this receipt right now.' });
    }
  };

  /** One file to read, or why it can't be: only files this app stored, and a private one only for whoever uploaded it. */
  const sourceOf = async (req: Request, url: unknown): Promise<{ source: ReceiptSource } | { status: number; message: string }> => {
    // A private receipt: the file is read here and sent as bytes (the reader can't open our address).
    const privateName = privateReceiptNameOf(url);
    if (privateName) {
      const file = await fileStore()?.get(`${PRIVATE_RECEIPT_KEY_PREFIX}${privateName}`);
      const me = String((req as Request & { user?: { id?: string; _id?: string } }).user?.id || (req as Request & { user?: { _id?: string } }).user?._id || '');
      if (!file || file.metadata.uploader !== me) return { status: 400, message: 'Upload the receipt first.' };
      const mediaType = file.contentType;
      if (!/^(image\/(jpeg|png|gif|webp)|application\/pdf)$/.test(mediaType)) return { status: 422, message: 'Couldn’t read this receipt.' };
      return { source: { data: file.body.toString('base64'), mediaType: mediaType as 'image/webp' } };
    }
    if (typeof url !== 'string' || !(isFilesCdnUrl(url) || isCloudinaryUrl(url)) || !isReceiptFolderUrl(url)) return { status: 400, message: 'Upload the receipt first.' };
    return { source: { url, pdf: isPdfSource(url) } };
  };

  // Wakes this function (and the AI client and the database connection in it) before the photo arrives. No rate limit: it
  // reads nothing and costs nothing but the call; the screen sends it at most every few minutes (WARM_READER_EVERY_MS).
  router.get('/scan/warm', authenticate, canUse, async (_req: Request, res: Response) => {
    if (!scanner) return res.status(204).end();
    try {
      scanner.warm?.();
      await db.listCategories();
    } catch (error) {
      console.error('[receipt-scan] warm-up failed:', error);
    }
    return res.status(204).end();
  });

  router.post('/scan', authenticate, canUse, burst, daily, async (req: Request, res: Response) => {
    if (!scanner) return res.status(503).json({ message: 'Reading receipts isn’t set up.' });
    // `data`: the caller's own photo or PDF, sent while it uploads (2026-12-21). One file only; the bytes are theirs, so
    // there is nothing to check about who stored it. A PDF must start like one (review S5).
    if (req.body?.data !== undefined) {
      const sent = scanDataOf(req.body.data);
      if (!sent) return res.status(400).json({ message: 'Send a photo or a small PDF of the receipt.' });
      if (sent.mediaType === 'application/pdf' && !isRealPdfDataUrl(req.body.data)) return res.status(400).json({ message: 'That file isn’t a PDF.' });
      return readIt({ data: sent.base64, mediaType: sent.mediaType }, res);
    }
    // `url` is one file; `urls` is several read together as one payment (2026-11-30). Repeats are read once.
    const asked: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls : [req.body?.url];
    const urls = [...new Set(asked)];
    if (!urls.length || urls.length > MAX_SCAN_FILES) return res.status(400).json({ message: `Read up to ${MAX_SCAN_FILES} files at a time.` });
    const sources: ReceiptSource[] = [];
    for (const url of urls) {
      const one = await sourceOf(req, url);
      if ('status' in one) return res.status(one.status).json({ message: one.message });
      sources.push(one.source);
    }
    return readIt(sources.length === 1 ? sources[0]! : sources, res);
  });

  return router;
}
