/**
 * "Charge changed, please verify" at the data layer (2026-12-17): the edge cases a route test can't reach — a receipt with no flag,
 * and a flag whose statement line no longer points at it. The ordinary flow is in routes/cardReceiptStatementsChargeChange.test.ts.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';

vi.mock('../appDb.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('../appDb.ts')>()), areaOn: () => 'postgres' }));

const { acceptChargeChange, releaseChargeChange, ChargeChangeError } = await import('./index.ts');
const { cardExpenses, cardExpenseHistory, companyCards } = await import('../schema/cardsSuppliers.ts');
const { cardStatementLines } = await import('../schema/cardStatements.ts');
const { users, locations, roles } = await import('../schema/reference.ts');

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEATTLE = hex(1), MARU = hex(2), CARD = hex(3);
const BY = { id: hex(9), name: 'Ann Count' };
const FLAG = { reference: 'gone-line', issuer: 'amex', at: '2026-12-17T18:00:00.000Z', by: 'Ann', was: { date: '2026-11-05', cents: 5040 }, now: { date: '2026-11-05', cents: 5540 } };

let client: PGlite, db: Db;
beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
  await db.insert(locations).values({ id: SEATTLE, name: 'Seattle' });
  await db.insert(users).values({ id: MARU, username: 'maruthi', displayName: 'Maruthi Ponugupati', passwordHash: 'x', role: 'sales_rep', homeLocationId: SEATTLE });
  await db.insert(companyCards).values({ id: CARD, userId: MARU, label: 'MARU92069', lastDigits: '92069' });
}, 60_000);
afterAll(async () => { await client?.close(); });

const receipt = (id: string, o: Record<string, unknown> = {}) => db.insert(cardExpenses).values({
  id, userId: MARU, holderName: 'Maruthi Ponugupati', cardId: CARD, cardLabel: 'MARU92069', locationId: SEATTLE, day: '2026-11-05', month: '2026-11', merchant: 'Jinya',
  cents: 5040, status: 'approved', receiptUrl: 'https://files.test/a.webp', approvedById: BY.id, approvedByName: 'Ann Count', approvedAt: new Date('2026-11-06T18:00:00Z'), ...o
});
const historyOf = async (id: string) => (await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, id))).map((h) => h.changes ?? '');

describe('verifying a charge change', () => {
  it('refuses a receipt with nothing to verify, whichever way it is answered', async () => {
    const id = hex(100);
    await receipt(id);
    await expect(acceptChargeChange(id, BY, null, db)).rejects.toBeInstanceOf(ChargeChangeError);
    await expect(releaseChargeChange(id, BY, null, db)).rejects.toThrow('There is no changed charge to verify on this receipt.');
    await expect(acceptChargeChange(hex(999), BY, null, db)).rejects.toBeInstanceOf(ChargeChangeError);
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, id)))[0]).toMatchObject({ cents: 5040, status: 'approved' });
  });

  it('refuses a voided receipt', async () => {
    const id = hex(101);
    await receipt(id, { chargeChange: FLAG, voidedAt: new Date(), voidReason: 'Duplicate' });
    await expect(acceptChargeChange(id, BY, null, db)).rejects.toBeInstanceOf(ChargeChangeError);
  });

  it('a flag whose line no longer points here is cleared by accepting it, and the receipt is left as it is', async () => {
    const id = hex(102);
    await receipt(id, { chargeChange: FLAG });
    const done = await acceptChargeChange(id, BY, null, db);
    expect(done).toEqual({ id, clearedApprovals: false });
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, id)))[0]).toMatchObject({ chargeChange: null, cents: 5040, status: 'approved', approvedById: BY.id });
    expect(await historyOf(id)).toContain('Amex charge gone-line no longer answers this receipt');
  });

  it('and by letting it go: nothing to unlink, the flag goes', async () => {
    const id = hex(103);
    await receipt(id, { chargeChange: FLAG });
    expect(await releaseChargeChange(id, BY, null, db)).toEqual({ id, reference: 'gone-line' });
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, id)))[0]).toMatchObject({ chargeChange: null, cents: 5040 });
    expect(await historyOf(id)).toContain('Not the Amex charge gone-line: the receipt was let go of it');
    expect(await db.select().from(cardStatementLines)).toHaveLength(0);
  });

  it('refuses a receipt that moved since the person opened it', async () => {
    const id = hex(104);
    await receipt(id, { chargeChange: FLAG, updatedAt: new Date('2026-12-17T10:00:00Z') });
    await expect(acceptChargeChange(id, BY, new Date('2026-12-01T00:00:00Z'), db)).rejects.toThrow();
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, id)))[0]!.chargeChange).not.toBeNull();
  });
});
