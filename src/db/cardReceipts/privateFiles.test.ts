/**
 * Moving receipts saved before 2026-11-20 from public links to private storage (privateFiles.ts + services/receiptPrivateCopy.ts),
 * on an in-memory Postgres with a fake file store.
 */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardExpenses, companyCards } from '../schema/cardsSuppliers.ts';
import { roles, users } from '../schema/reference.ts';
import { planPrivateMove, publicKindOf, swapToPrivate, undoPrivateMove, publicFilesToDelete } from './privateFiles.ts';
import { runPrivateCopy, cdnKeyOf, type Fetched } from '../../services/receiptPrivateCopy.ts';
import { privateReceiptNameOf } from '../../utils/cardReceipts.ts';
import type { FileStore, PutOptions } from '../../services/fileStore.ts';

const CDN = 'https://files.test';
const BASES = [CDN];
const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10);
const HOLDER = hex(500);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PDF = Buffer.from('%PDF-1.7 receipt');
const PRIVATE = '/api/card-receipts/files/img_1732000000000_aaaaaaaaaaaaaaaaaaaaaaaa.jpg';
const UPDATED = new Date('2026-11-10T12:00:00Z');
let client: PGlite, db: Db;

const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(n), cardId: CARD, userId: HOLDER, cardLabel: 'MARU92069', holderName: 'Maruthi', day: `2026-11-0${n}`, month: '2026-11', merchant: `M${n}`,
  cents: 1000 + n, status: 'waiting', receiptUrl: '', createdAt: UPDATED, updatedAt: UPDATED, ...over
});

/** A file store that keeps files in a map, like S3: get by key, put by key, remove by "s3:<key>" or CDN link. */
function fakeStore(files: Record<string, Buffer>) {
  const puts: Array<PutOptions & { size: number }> = [];
  const removed: string[] = [];
  const store: FileStore = {
    backend: 's3',
    async get(key) { return files[key] ? { body: files[key]!, contentType: '', metadata: {} } : null; },
    async put(buffer, options) { files[options.key] = buffer; puts.push({ ...options, size: buffer.length }); return { url: `${CDN}/${options.key}`, id: `s3:${options.key}` }; },
    async remove(idOrUrl) {
      const key = String(idOrUrl).startsWith('s3:') ? String(idOrUrl).slice(3) : cdnKeyOf(String(idOrUrl), BASES);
      removed.push(String(idOrUrl));
      if (!key || !files[key]) return false;
      delete files[key];
      return true;
    }
  };
  return { store, puts, removed, files };
}
const fetchBytes = async (url: string): Promise<Fetched> =>
  url.endsWith('gone.jpg') ? { ok: false, status: 404, body: Buffer.alloc(0) } : { ok: true, status: 200, body: JPEG };
const row = async (n: number) => (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(n))))[0]!;

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
  await db.insert(users).values({ id: HOLDER, username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep' });
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(cardExpenses).values([
    expense(1, { receiptUrl: `${CDN}/CardReceipts/img_1.webp`, receiptHash: 'a'.repeat(64) }),                     // CDN → moved
    expense(2, { receiptUrl: PRIVATE }),                                                                            // private already
    expense(3, { receiptUrl: 'https://res.cloudinary.com/demo/image/upload/v1/CardReceipts/img_3.jpg',             // Cloudinary + a private extra
      moreReceipts: [{ url: PRIVATE, hash: '' }, { url: `${CDN}/CardReceipts/doc_3.pdf`, hash: '' }] }),
    expense(4, { receiptUrl: '/uploads/CardReceipts/img_4.webp' }),                                                // disk → listed only
    expense(5, { receiptUrl: 'https://res.cloudinary.com/demo/image/upload/v1/CardReceipts/gone.jpg' }),           // fetch fails
    expense(6, { status: 'missing' }),                                                                              // no file
    expense(7, { receiptUrl: `${CDN}/CardReceipts/img_1.webp`, voidedAt: new Date('2026-11-12T00:00:00Z') })       // shares #1's file, voided
  ]);
});
afterEach(async () => { await client.close(); });

const startingFiles = () => ({ 'CardReceipts/img_1.webp': JPEG, 'CardReceipts/doc_3.pdf': PDF });

describe('private receipt files', () => {
  it('sorts links by where they are kept', () => {
    expect(publicKindOf('', BASES)).toBeNull();
    expect(publicKindOf(PRIVATE, BASES)).toBeNull();
    expect(publicKindOf(`${CDN}/CardReceipts/x.webp`, BASES)).toBe('cdn');
    expect(publicKindOf('https://res.cloudinary.com/demo/image/upload/x.jpg', BASES)).toBe('cloudinary');
    expect(publicKindOf('/uploads/CardReceipts/x.webp', BASES)).toBe('disk');
    expect(publicKindOf('https://example.com/x.jpg', BASES)).toBe('other');
    expect(cdnKeyOf(`${CDN}/CardReceipts/a%20b.webp?download=x`, BASES)).toBe('CardReceipts/a b.webp');
  });

  it('plans only receipts that still hold a public file, extras included', async () => {
    const plan = await planPrivateMove(db, BASES);
    expect(plan.items.map(i => i.expenseId)).toEqual([hex(1), hex(3), hex(4), hex(5), hex(7)]);
    expect(plan.withFiles).toBe(6);
    expect(plan.privateOnly).toBe(1);
    expect(plan.counts).toEqual({ cdn: 3, cloudinary: 2, disk: 1, other: 0 });
    expect(plan.items[1]!.files.map(f => f.slot)).toEqual(['receipt', 1]);
  });

  it('copies each file privately for the cardholder and swaps the links, leaving the rest of the receipt alone', async () => {
    const { store, puts } = fakeStore(startingFiles());
    const before1 = await row(1);
    const out = await runPrivateCopy(db, await planPrivateMove(db, BASES), { store, fetchBytes, bases: BASES }, 'run1');
    expect(out).toMatchObject({ moved: 3, changed: 0, copied: 3 });
    expect(out.problems.map(p => [p.expenseId, p.problem])).toEqual([
      [hex(4), 'kept on the server’s disk, not in file storage'],
      [hex(5), 'Cloudinary answered 404']
    ]);
    const r1 = await row(1);
    expect(privateReceiptNameOf(r1.receiptUrl)).toMatch(/^img_\d+_[0-9a-f]{24}\.jpg$/);
    expect({ ...r1, receiptUrl: before1.receiptUrl }).toEqual(before1); // nothing else changed, updatedAt included
    // #7 shares #1's public file: one copy, both point at it.
    expect((await row(7)).receiptUrl).toBe(r1.receiptUrl);
    // #3: the Cloudinary file and the CDN extra are copied, the private extra kept, hashes kept.
    const r3 = await row(3);
    expect(privateReceiptNameOf(r3.receiptUrl)).not.toBe('');
    const more = r3.moreReceipts as Array<{ url: string }>;
    expect(more[0]!.url).toBe(PRIVATE);
    expect(privateReceiptNameOf(more[1]!.url)).toMatch(/^pdf_.*\.pdf$/);
    expect((await row(4)).receiptUrl).toBe('/uploads/CardReceipts/img_4.webp');
    // Stored under private/ with the holder and a fingerprint (the saved one when the receipt had it).
    expect(puts.every(p => p.key.startsWith('private/CardReceipts/') && p.metadata?.uploader === HOLDER && /^[0-9a-f]{64}$/.test(p.metadata?.sha256 ?? ''))).toBe(true);
    expect(puts.find(p => p.key.endsWith(privateReceiptNameOf(r1.receiptUrl)))?.metadata?.sha256).toBe('a'.repeat(64));
    // A second run finds only what couldn't be copied.
    expect((await planPrivateMove(db, BASES)).items.map(i => i.expenseId)).toEqual([hex(4), hex(5)]);
  });

  it('skips a receipt changed after the plan was read and removes the copy made for it', async () => {
    const { store, removed } = fakeStore(startingFiles());
    const plan = await planPrivateMove(db, BASES);
    plan.items = plan.items.filter(i => i.expenseId === hex(1));
    await db.update(cardExpenses).set({ receiptUrl: PRIVATE }).where(eq(cardExpenses.id, hex(1)));
    const out = await runPrivateCopy(db, plan, { store, fetchBytes, bases: BASES }, 'run2');
    expect(out).toMatchObject({ moved: 0, changed: 1, copied: 0 });
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatch(/^s3:private\/CardReceipts\//);
    expect((await row(1)).receiptUrl).toBe(PRIVATE);
  });

  it('undo puts the public links back, except on a receipt changed since', async () => {
    const { store } = fakeStore(startingFiles());
    await runPrivateCopy(db, await planPrivateMove(db, BASES), { store, fetchBytes, bases: BASES }, 'run3');
    await db.update(cardExpenses).set({ receiptUrl: PRIVATE }).where(eq(cardExpenses.id, hex(7)));
    expect(await undoPrivateMove(db, 'run3')).toEqual({ restored: 2, changed: 1, found: 3 });
    expect((await row(1)).receiptUrl).toBe(`${CDN}/CardReceipts/img_1.webp`);
    expect((await row(3)).moreReceipts).toEqual([{ url: PRIVATE, hash: '' }, { url: `${CDN}/CardReceipts/doc_3.pdf`, hash: '' }]);
    expect((await row(7)).receiptUrl).toBe(PRIVATE);
    expect(await undoPrivateMove(db, 'nope')).toEqual({ restored: 0, changed: 0, found: 0 });
  });

  it('lists a public file for deletion only when no receipt holds it any more', async () => {
    const { store } = fakeStore(startingFiles());
    await runPrivateCopy(db, await planPrivateMove(db, BASES), { store, fetchBytes, bases: BASES }, 'run4');
    expect((await publicFilesToDelete(db, 'run4')).urls).toEqual([
      `${CDN}/CardReceipts/doc_3.pdf`, `${CDN}/CardReceipts/img_1.webp`, 'https://res.cloudinary.com/demo/image/upload/v1/CardReceipts/img_3.jpg'
    ]);
    // Someone puts #1's old public link back on a receipt: that file must stay, and #1's backup no longer matches.
    await db.update(cardExpenses).set({ receiptUrl: `${CDN}/CardReceipts/img_1.webp` }).where(eq(cardExpenses.id, hex(1)));
    const later = await publicFilesToDelete(db, 'run4');
    expect(later.urls).not.toContain(`${CDN}/CardReceipts/img_1.webp`);
    expect(later.kept).toBe(1);
  });

  it('writes nothing when no file of the receipt was copied', async () => {
    const plan = await planPrivateMove(db, BASES);
    expect(await swapToPrivate(db, plan.items.find(i => i.expenseId === hex(4))!, {}, 'run5')).toBe('nothing');
  });

  it('refuses to run without the S3 store', async () => {
    const { store } = fakeStore({});
    await expect(runPrivateCopy(db, await planPrivateMove(db, BASES), { store: { ...store, backend: 'cloudinary' }, bases: BASES }, 'x')).rejects.toThrow(/S3/);
  });
});
