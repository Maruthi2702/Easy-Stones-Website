// Review of 2026-11-30: a receipt just saved is matched on what it is NOW, read again under its row lock, and an edit can't
// move the day or total of a receipt a statement line already answers. On an in-memory Postgres.
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines, cardStatementImports as imports } from '../schema/cardStatements.ts';
import { cardExpenses, companyCards } from '../schema/cardsSuppliers.ts';
import { claimUpload } from './index.ts';
import { changeExpense } from '../cardReceipts/postgres.ts';
import { StaleExpenseError } from '../cardReceipts/types.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const CARD = hex(10), EXP = hex(1);
const BY = { id: hex(900), name: 'Maria' };
let client: PGlite, db: Db;

const expense = (over: Record<string, unknown> = {}) => ({
  id: EXP, cardId: CARD, cardLabel: 'MARU92069', holderName: 'Maria', day: '2026-11-05', month: '2026-11', merchant: 'Shell', cents: 1000, status: 'waiting', ...over
});
const linkOf = async () => ((await db.select().from(lines).where(eq(lines.reference, 'R1')))[0] as { expenseId: string | null }).expenseId;

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(companyCards).values({ id: CARD, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
  await db.insert(imports).values({ id: 'imp', issuer: 'amex', fileName: 'a.xlsx', lines: 1, added: 1, byId: BY.id, byName: 'Ann', at: new Date('2026-11-06T18:00:00Z') });
  await db.insert(lines).values({ reference: 'R1', issuer: 'amex', day: '2026-11-05', digits: '92069', cents: 1000, kind: 'charge', cardId: CARD, firstImportId: 'imp', lastImportId: 'imp', expenseId: null });
});
afterEach(async () => { await client.close(); });

describe('claimUpload reads the receipt again', () => {
  it('does not link a $10 charge to a receipt that has become $20, whatever the caller still says', async () => {
    await db.insert(cardExpenses).values(expense({ cents: 2000 }));
    expect(await claimUpload({ id: EXP, cardId: CARD, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
    expect(await linkOf()).toBeNull();
  });

  it('links on the receipt’s real amount even when the caller’s copy is out of date', async () => {
    await db.insert(cardExpenses).values(expense({ cents: 1000 }));
    expect(await claimUpload({ id: EXP, cardId: CARD, date: '2026-11-05', cents: 2000 }, BY, db)).toBe('');
    expect(await linkOf()).toBe(EXP);
  });

  it('answers nothing for a receipt voided or gone since', async () => {
    expect(await claimUpload({ id: EXP, cardId: CARD, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
    await db.insert(cardExpenses).values(expense({ voidedAt: new Date() }));
    expect(await claimUpload({ id: EXP, cardId: CARD, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
    expect(await linkOf()).toBeNull();
  });
});

describe('an edit that must keep a statement match', () => {
  const edit = (set: Record<string, unknown>) => changeExpense(db, EXP, set, { at: new Date(), by: 'Maria', action: 'edited', keepsMatch: true, changes: 'total' });

  it('is refused if a line now answers the receipt and the total would change', async () => {
    await db.insert(cardExpenses).values(expense());
    await db.update(lines).set({ expenseId: EXP }).where(eq(lines.reference, 'R1'));
    await expect(edit({ cents: 5000, date: '2026-11-05' })).rejects.toBeInstanceOf(StaleExpenseError);
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, EXP)))[0]!.cents).toBe(1000);
    // The same day and total still save (a note or category change).
    await expect(edit({ cents: 1000, date: '2026-11-05', note: 'Truck' })).resolves.toBeTruthy();
  });

  it('is allowed while nothing answers it', async () => {
    await db.insert(cardExpenses).values(expense());
    await expect(edit({ cents: 5000, date: '2026-11-05' })).resolves.toBeTruthy();
    expect((await db.select().from(cardExpenses).where(eq(cardExpenses.id, EXP)))[0]!.cents).toBe(5000);
  });
});
