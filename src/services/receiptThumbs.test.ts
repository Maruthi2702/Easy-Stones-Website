import { describe, it, expect, vi, afterEach } from 'vitest';
import sharp from 'sharp';
import { canHaveThumb, readThumb, saveThumb, shrink, thumbKeyOf } from './receiptThumbs.ts';
import type { FileStore, ReadFile } from './fileStore.ts';

const NAME = 'img_1700000000000_0123456789abcdef01234567.jpg';
const png = (w = 1200, h = 900) => sharp({ create: { width: w, height: h, channels: 3, background: '#aaaaaa' } }).png().toBuffer();
const original = async (over: Partial<ReadFile> = {}): Promise<ReadFile> => ({ body: await png(), contentType: 'image/png', metadata: { uploader: 'u1' }, ...over });
const storeWith = (put?: unknown, get?: unknown) => ({ backend: 's3', put, get } as unknown as FileStore);

afterEach(() => vi.restoreAllMocks());

describe('receipt thumbnails (speed plan, phase 4)', () => {
  it('keeps the small picture under its own prefix, never inside the receipt folder', () => {
    expect(thumbKeyOf(NAME)).toBe(`private/CardReceiptThumbs/240/${NAME}`);
    expect(thumbKeyOf(NAME, 120)).toBe(`private/CardReceiptThumbs/120/${NAME}`);
    expect(thumbKeyOf(NAME).startsWith('private/CardReceipts/')).toBe(false);
  });

  it('only a private photo can have one', () => {
    expect(canHaveThumb(NAME, 'image/jpeg')).toBe(true);
    expect(canHaveThumb(NAME, 'image/png')).toBe(true);
    expect(canHaveThumb(NAME, 'image/gif')).toBe(false);
    expect(canHaveThumb('pdf_1700000000000_0123456789abcdef01234567.pdf', 'application/pdf')).toBe(false);
    expect(canHaveThumb('../secret.jpg', 'image/jpeg')).toBe(false);
  });

  it('shrinks to the width, never enlarges, and answers null for what is not a picture', async () => {
    expect((await sharp((await shrink(await png()))!).metadata()).width).toBe(240);
    expect((await sharp((await shrink(await png(100, 80)))!).metadata()).width).toBe(100);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await shrink(Buffer.from('not a picture'))).toBeNull();
  });

  it('puts the small picture with the original’s uploader', async () => {
    const put = vi.fn(async () => ({ url: '', id: '' }));
    expect(await saveThumb(storeWith(put), NAME, await original())).toBe(true);
    const [body, options] = put.mock.calls[0] as unknown as [Buffer, { key: string; metadata: Record<string, string> }];
    expect(options.key).toBe(thumbKeyOf(NAME));
    expect(options.metadata).toEqual({ uploader: 'u1' });
    expect((await sharp(body).metadata()).width).toBe(240);
    // An original that names no uploader still keeps one, so an unsaved receipt can never be opened by "undefined".
    await saveThumb(storeWith(put), NAME, await original({ metadata: {} }));
    expect((put.mock.calls[1] as unknown as [Buffer, { metadata: Record<string, string> }])[1].metadata).toEqual({ uploader: 'unknown' });
  });

  it('never throws and never keeps anything it should not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const put = vi.fn(async () => ({ url: '', id: '' }));
    expect(await saveThumb(storeWith(put), NAME, await original({ contentType: 'application/pdf' }))).toBe(false);
    expect(await saveThumb(storeWith(put), NAME, await original({ body: Buffer.from('junk') }))).toBe(false);
    expect(await saveThumb(storeWith(undefined), NAME, await original())).toBe(false);          // a store that can't write
    expect(await saveThumb(storeWith(async () => { throw new Error('S3 refused'); }), NAME, await original())).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });

  it('reads the stored picture, or null when there is none or the store fails', async () => {
    const file: ReadFile = { body: Buffer.from('x'), contentType: 'image/jpeg', metadata: {} };
    expect(await readThumb(storeWith(undefined, async (k: string) => (k === thumbKeyOf(NAME) ? file : null)), NAME)).toBe(file);
    expect(await readThumb(storeWith(undefined, async () => null), NAME)).toBeNull();
    expect(await readThumb(storeWith(undefined, async () => { throw new Error('down'); }), NAME)).toBeNull();
  });
});
