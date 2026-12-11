import { describe, expect, it } from 'vitest';
import { ZipWriter } from './zipWriter.ts';
import { readZip } from './zipReader.testutil.ts';

describe('ZipWriter', () => {
  it('writes files a reader gets back whole, names in UTF-8, in small chunks to the sink', async () => {
    const chunks: Buffer[] = [];
    const zip = new ZipWriter(async (c) => { chunks.push(c); }, () => new Date(2026, 11, 9, 10, 30));
    await zip.add('Receipts index.xlsx', Buffer.from('index'));
    await zip.add('Amex/2026-11/2026-11-05 MARU92069 Café 12.00.jpg', Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
    await zip.add('Encore/2026-11/empty.pdf', Buffer.alloc(0));
    const done = await zip.finish();
    const all = Buffer.concat(chunks);
    expect(done).toEqual({ bytes: all.length, files: 3 });
    expect(readZip(all)).toEqual([
      { name: 'Receipts index.xlsx', data: Buffer.from('index') },
      { name: 'Amex/2026-11/2026-11-05 MARU92069 Café 12.00.jpg', data: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]) },
      { name: 'Encore/2026-11/empty.pdf', data: Buffer.alloc(0) }
    ]);
    // A file's bytes go to the sink on their own, never copied into one big buffer.
    expect(chunks.some((c) => c.equals(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3])))).toBe(true);
  });
  it('refuses to add after it is finished', async () => {
    const zip = new ZipWriter(async () => {});
    await zip.finish();
    await expect(zip.add('a.txt', Buffer.from('a'))).rejects.toThrow(/finished/);
  });
});
