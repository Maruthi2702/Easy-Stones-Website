/** audits: a request with nothing to write is ready at once, one past its day reads expired, and the lease writes refuse a run that no longer holds it. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardReceiptAudits } from '../schema/cardsSuppliers.ts';
import { createAudit, getAudit, auditPlan, claimAuditLease, renewAudit, partDone, releaseAudit, failAudit, recentAudits, auditsWaiting, type AuditPartState } from './audits.ts';

let client: PGlite, db: Db;
const input = (id: string, parts: AuditPartState[] = []) => ({
  id, requestedBy: 'u1', requestedByName: 'Ann', from: '2026-01-01', to: '2026-12-31', bank: '' as const, includeVoided: false,
  plan: { entries: [], rows: [], receipts: 0, noFile: 0 }, parts, totalFiles: parts.reduce((s, p) => s + p.files, 0), totalBytes: 0
});
const part = (n: number, over: Partial<AuditPartState> = {}): AuditPartState => ({ n, files: 2, bytes: 10, name: `p${n}.zip`, key: `k${n}`, zipBytes: 0, doneAt: null, ...over });

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
});
afterEach(async () => { await client.close(); });

describe('audit requests', () => {
  it('nothing to write is ready at once with a day to download it', async () => {
    const rec = await createAudit(input('a1'), db);
    expect(rec.status).toBe('ready');
    expect(rec.expiresAt).not.toBeNull();
    expect(rec.bank).toBe('');
  });
  it('a ready request past its day reads expired, and missing ones read null', async () => {
    await createAudit(input('a2'), db);
    await db.update(cardReceiptAudits).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(cardReceiptAudits.id, 'a2'));
    expect((await getAudit('a2', db))!.status).toBe('expired');
    expect(await getAudit('nope', db)).toBeNull();
    expect(await auditPlan('nope', db)).toBeNull();
    expect(await auditPlan('a2', db)).toMatchObject({ receipts: 0 });
  });
  it('a lease belongs to the run that took it', async () => {
    await createAudit(input('a3', [part(1), part(2)]), db);
    const now = new Date();
    expect(await auditsWaiting(now, db)).toEqual(['a3']);
    const lease = (await claimAuditLease('a3', now, 60_000, db))!;
    expect(await claimAuditLease('a3', now, 60_000, db)).toBeNull();
    expect(await renewAudit('a3', lease + 5, now, 1000, db)).toBe(false);
    expect(await renewAudit('a3', lease, now, 1000, db)).toBe(true);
    expect(await partDone('a3', [part(1, { doneAt: 'x' }), part(2)], now, 1000, lease + 5, db)).toBe(false);
    expect(await partDone('a3', [part(1, { doneAt: 'x' }), part(2)], now, 1000, lease, db)).toBe(true);
    expect((await getAudit('a3', db))!.doneFiles).toBe(2);
    expect(await releaseAudit('a3', now, 'out of time', lease + 5, db)).toBe(false);
    expect(await releaseAudit('a3', now, 'out of time', lease, db)).toBe(true);
    expect(await releaseAudit('a3', now, '', undefined, db)).toBe(true);
    expect((await getAudit('a3', db))!.error).toBe('out of time');
    expect(await failAudit('a3', now, 'too many tries', lease + 5, db)).toBe(false);
    expect(await failAudit('a3', now, 'too many tries', undefined, db)).toBe(true);
    expect((await getAudit('a3', db))!.status).toBe('failed');
    expect((await recentAudits('u1', new Date(0), db)).map(r => r.id).sort()).toEqual(['a1'].filter(() => false).concat(['a3']));
  });
  it('the last ZIP finishing makes it ready', async () => {
    await createAudit(input('a4', [part(1)]), db);
    const now = new Date();
    const lease = (await claimAuditLease('a4', now, 1000, db))!;
    expect(await partDone('a4', [part(1, { doneAt: 'x' })], now, 5000, lease, db)).toBe(true);
    expect((await getAudit('a4', db))!.status).toBe('ready');
  });
});
