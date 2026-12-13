import { describe, it, expect, vi, beforeEach } from 'vitest';

const swap = vi.hoisted(() => vi.fn());
vi.mock('../db/cardReceipts/privateFiles.ts', () => ({ swapToPrivate: swap }));

import { cdnKeyOf, readPublicFile, copyToPrivate, runPrivateCopy, type CopyDeps } from './receiptPrivateCopy.ts';
import type { FileStore } from './fileStore.ts';
import type { MoveItem, MovePlan, PublicFile } from '../db/cardReceipts/privateFiles.ts';

const CDN = 'https://files.test';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PDF = Buffer.from('%PDF-1.7 receipt');

function store(files: Record<string, Buffer> = {}, backend = 's3') {
  const puts: Array<{ key: string; metadata?: Record<string, string> }> = [];
  const removed: string[] = [];
  const s = {
    backend,
    get: vi.fn(async (k: string) => files[k] ? { body: files[k]!, contentType: '', metadata: {} } : null),
    put: vi.fn(async (b: Buffer, o: { key: string; metadata?: Record<string, string> }) => { puts.push(o); return { url: `${CDN}/${o.key}`, id: `s3:${o.key}` }; }),
    remove: vi.fn(async (id: string) => { removed.push(id); return true; })
  };
  return { s: s as unknown as FileStore, puts, removed };
}
const file = (over: Partial<PublicFile> = {}): PublicFile => ({ url: `${CDN}/CardReceipts/a.jpg`, slot: 'receipt', kind: 'cdn', hash: '', ...over });
const item = (over: Partial<MoveItem> = {}, files: PublicFile[] = [file()]): MoveItem => ({
  expenseId: 'e1', userId: '', holderName: '', merchant: '', cents: 1, day: '2026-11-01', voided: false, links: { receiptUrl: '', moreReceipts: [] }, files, ...over
});
const plan = (items: MoveItem[]): MovePlan => ({ items, withFiles: items.length, privateOnly: 0, counts: { cdn: 0, cloudinary: 0, disk: 0, other: 0 } });
beforeEach(() => { vi.clearAllMocks(); });

describe('cdnKeyOf', () => {
  it('uses the deployment’s own bases when none are passed, and gives up on a link that cannot be decoded', () => {
    expect(cdnKeyOf('https://nobody.test/x.jpg')).toBe('');
    expect(cdnKeyOf(`${CDN}/a/%E0%A4%A.jpg`, [CDN])).toBe('');
  });
});

describe('readPublicFile', () => {
  it('says why a file cannot be read', async () => {
    const { s } = store({});
    const deps: CopyDeps = { store: s, bases: [CDN] };
    expect(await readPublicFile(file({ kind: 'disk' }), deps)).toEqual({ problem: expect.stringContaining('disk') });
    expect(await readPublicFile(file({ kind: 'other' }), deps)).toEqual({ problem: expect.stringContaining('not a file this app stored') });
    expect(await readPublicFile(file({ url: 'https://elsewhere.test/a.jpg' }), deps)).toEqual({ problem: 'not found in file storage' });
    expect(await readPublicFile(file(), deps)).toEqual({ problem: 'not found in file storage' });
    expect(await readPublicFile(file({ kind: 'cloudinary', url: 'http://res.cloudinary.com/a.jpg' }), deps)).toEqual({ problem: 'not an https link' });
    const bad = await readPublicFile(file({ kind: 'cloudinary', url: 'https://res.cloudinary.com/a.jpg' }), { ...deps, fetchBytes: async () => ({ ok: false, status: 404, body: Buffer.alloc(0) }) });
    expect(bad).toEqual({ problem: 'Cloudinary answered 404' });
    const threw = await readPublicFile(file({ kind: 'cloudinary', url: 'https://res.cloudinary.com/a.jpg' }), { ...deps, fetchBytes: async () => { throw new Error('boom'); } });
    expect(threw).toEqual({ problem: 'could not be fetched (boom)' });
  });
  it('reads from the bucket, and over the network with the default fetch', async () => {
    const { s } = store({ 'CardReceipts/a.jpg': JPEG });
    expect(await readPublicFile(file(), { store: s, bases: [CDN] })).toEqual({ body: JPEG });
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JPEG, { status: 200 }));
    const net = await readPublicFile(file({ kind: 'cloudinary', url: 'https://res.cloudinary.com/a.jpg' }), { store: s });
    expect('body' in net && net.body.length).toBe(JPEG.length);
    spy.mockRestore();
  });
});

describe('copyToPrivate', () => {
  const ok = (body: Buffer) => ({ store: store().s, fetchBytes: async () => ({ ok: true, status: 200, body }) });
  const cloud = file({ kind: 'cloudinary', url: 'https://res.cloudinary.com/a.jpg' });
  it('refuses an empty file, a file over the limit and one the page cannot show', async () => {
    expect(await copyToPrivate(cloud, item(), ok(Buffer.alloc(0)))).toEqual({ problem: 'the file is empty' });
    expect(await copyToPrivate(cloud, item(), { ...ok(JPEG), maxBytes: 2 })).toEqual({ problem: expect.stringContaining('too big') });
    expect(await copyToPrivate(cloud, item(), ok(Buffer.from('plain text here')))).toEqual({ problem: expect.stringContaining('not a photo or PDF') });
  });
  it('keeps a good fingerprint and works out a missing one, naming the uploader or "unknown"', async () => {
    const a = store();
    const good = await copyToPrivate(file({ hash: 'a'.repeat(64) }), item({ userId: 'u9' }), { store: a.s, bases: [CDN], now: () => 1732000000005, maxBytes: undefined, ...{ fetchBytes: undefined } });
    expect('problem' in good).toBe(true); // not in the bucket
    const b = store({ 'CardReceipts/a.jpg': JPEG, 'CardReceipts/b.pdf': PDF });
    const one = await copyToPrivate(file({ hash: 'a'.repeat(64) }), item({ userId: 'u9' }), { store: b.s, bases: [CDN], now: () => 1732000000005 });
    expect(one).toMatchObject({ key: expect.stringMatching(/^private\/CardReceipts\/img_1732000000005_/) });
    const two = await copyToPrivate(file({ url: `${CDN}/CardReceipts/b.pdf`, hash: 'short' }), item(), { store: b.s, bases: [CDN], now: () => 1732000000006 });
    expect(two).toMatchObject({ key: expect.stringMatching(/pdf_1732000000006_.*\.pdf$/) });
    expect(b.puts[0]!.metadata).toMatchObject({ uploader: 'u9', sha256: 'a'.repeat(64) });
    expect(b.puts[1]!.metadata).toMatchObject({ uploader: 'unknown' });
    expect(b.puts[1]!.metadata!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('runPrivateCopy', () => {
  it('needs the S3 store', async () => {
    await expect(runPrivateCopy({} as never, plan([]), { store: store({}, 'cloudinary').s }, 'run')).rejects.toThrow(/S3/);
  });
  it('copies a shared link once, lists a failure, and takes the copies back when the expense changed meanwhile', async () => {
    const { s, removed } = store({ 'CardReceipts/a.jpg': JPEG, 'CardReceipts/c.jpg': JPEG });
    swap.mockResolvedValueOnce('moved').mockResolvedValueOnce('moved').mockResolvedValueOnce('changed');
    const seen: Array<[number, number]> = [];
    const items = [
      item({ expenseId: 'e1' }), item({ expenseId: 'e2' }),
      item({ expenseId: 'e3' }, [file({ url: `${CDN}/CardReceipts/gone.jpg` }), file({ kind: 'cloudinary', url: 'https://res.cloudinary.com/x.jpg' }), file({ url: `${CDN}/CardReceipts/c.jpg`, slot: 0 })])
    ];
    const res = await runPrivateCopy({} as never, plan(items), { store: s, bases: [CDN], fetchBytes: async () => { throw new Error('net'); } }, 'run', (d, t) => seen.push([d, t]));
    expect(res.moved).toBe(2);
    expect(res.changed).toBe(1);
    expect(res.problems.map(p => p.expenseId)).toEqual(['e3', 'e3']);
    expect(removed).toHaveLength(1);
    expect(seen).toEqual([[1, 3], [2, 3], [3, 3]]);
  });
  it('a copy that throws is listed with its message', async () => {
    const { s } = store({ 'CardReceipts/a.jpg': JPEG });
    (s.put as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('bucket full'));
    swap.mockResolvedValue('moved');
    const res = await runPrivateCopy({} as never, plan([item()]), { store: s, bases: [CDN] }, 'run');
    expect(res.problems[0]!.problem).toBe('copy failed (bucket full)');
  });
});
