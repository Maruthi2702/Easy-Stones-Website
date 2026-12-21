// Read while it uploads (2026-12-21): when the early reading starts, when its answer is used, and when the stored file
// is read instead.
import { describe, it, expect, vi } from 'vitest';
import { readingOf, startEarlyRead, wakesReader, type ScanAnswer } from './readWhileUploading';
import { MAX_SCAN_DATA_CHARS } from '../../utils/receiptScan';

const READ: ScanAnswer = { scan: { isReceipt: true, date: '2026-12-20', merchant: 'Shell', totalCents: 1000, subtotalCents: null, feesCents: null, taxCents: null, tipCents: null, category: '' } };
const JPEG = 'data:image/jpeg;base64,YWJj';
const failing = (status?: number) => Object.assign(new Error('no'), status === undefined ? {} : { status });

describe('startEarlyRead', () => {
  it('starts reading a small photo or PDF from its bytes', async () => {
    const scan = vi.fn(async () => READ);
    await expect(startEarlyRead(scan, JPEG)).resolves.toEqual(READ);
    expect(scan).toHaveBeenCalledWith({ data: JPEG });
    expect(startEarlyRead(scan, 'data:application/pdf;base64,JVBERi0=')).not.toBeNull();
  });

  it('starts nothing without a reader, for a big file, or for anything else', () => {
    const scan = vi.fn(async () => READ);
    expect(startEarlyRead(undefined, JPEG)).toBeNull();
    expect(startEarlyRead(scan, `data:image/jpeg;base64,${'A'.repeat(MAX_SCAN_DATA_CHARS)}`)).toBeNull();
    expect(startEarlyRead(scan, 'https://files/1.jpg')).toBeNull();
    expect(startEarlyRead(scan, 'data:image/heic;base64,YWJj')).toBeNull();
    expect(scan).not.toHaveBeenCalled();
  });

  it('a failure before anyone waits on it is not an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    startEarlyRead(async () => { throw failing(500); }, JPEG);
    await new Promise((r) => setTimeout(r, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('readingOf', () => {
  it('uses the early answer and never reads the stored file', async () => {
    const stored = vi.fn(async () => READ);
    await expect(readingOf(Promise.resolve(READ), stored)).resolves.toBe(READ);
    expect(stored).not.toHaveBeenCalled();
  });

  it('reads the stored file when nothing started early', async () => {
    const stored = vi.fn(async () => READ);
    await expect(readingOf(null, stored)).resolves.toBe(READ);
    expect(stored).toHaveBeenCalledTimes(1);
  });

  it('reads the stored file when the early reading failed in a way a second try can fix', async () => {
    for (const status of [400, 404, 413, 500, 0, undefined]) {
      const stored = vi.fn(async () => READ);
      await expect(readingOf(Promise.reject(failing(status)), stored)).resolves.toBe(READ);
      expect(stored).toHaveBeenCalledTimes(1);
    }
  });

  it('does not try again when reading is off, over the limit, or the reader could not do it', async () => {
    for (const status of [422, 429, 502, 503]) {
      const stored = vi.fn(async () => READ);
      await expect(readingOf(Promise.reject(failing(status)), stored)).rejects.toMatchObject({ status });
      expect(stored).not.toHaveBeenCalled();
    }
  });

  it('passes on the stored reading\'s own failure', async () => {
    await expect(readingOf(Promise.reject(failing(400)), async () => { throw failing(502); })).rejects.toMatchObject({ status: 502 });
  });
});

describe('wakesReader', () => {
  it('wakes the reader on the steps where a photo is about to be picked or taken', () => {
    for (const kind of ['choose', 'camera', 'several', 'add', 'attach', 'attach-camera']) expect(wakesReader({ kind })).toBe(true);
    expect(wakesReader({ kind: 'edit', files: [new File(['x'], 'r.jpg')] })).toBe(true);
  });

  it('not when nothing is open, or the step takes no photo', () => {
    expect(wakesReader(null)).toBe(false);
    for (const kind of ['edit', 'export', 'audit', 'void', 'delete', 'noreceipt', 'ask', 'remind']) expect(wakesReader({ kind })).toBe(false);
    expect(wakesReader({ kind: 'edit', files: [] })).toBe(false);
  });
});
