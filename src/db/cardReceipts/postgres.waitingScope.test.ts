/**
 * Waiting for me, narrowed in the database for the viewer (speed plan phase 2): the read skips rows the viewer's switches could
 * never make theirs, and what it still returns, judged by the one rule (waitingReason), is exactly what the full read gives.
 * In-memory Postgres.
 */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { locations, roles, users } from '../schema/reference.ts';
import * as pg from './postgres.ts';
import { CARD_RECEIPTS } from '../../utils/cardReceipts.ts';
import { waitingReason, waitingScopeOf, type ApprovalViewer } from '../../utils/receiptApproval.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEA = hex(60), KENT = hex(61), CAT = hex(20);
const HOLDERS = [{ id: hex(71), card: hex(11), name: 'sea', home: SEA, branch: 'Seattle' }, { id: hex(72), card: hex(12), name: 'kent', home: KENT, branch: 'Kent' }, { id: hex(73), card: hex(13), name: 'nohome', home: null, branch: '' }];
let client: PGlite, db: Db;
const doc = (n: number, h: (typeof HOLDERS)[number], over: Record<string, unknown> = {}) => ({
  userId: h.id, holderName: h.name, cardId: h.card, cardLabel: `C${h.card.slice(-2)}`, location: h.branch, date: '2026-11-05', month: '2026-11', merchant: `M${n}`, cents: 1000 + n, status: 'waiting', category: 'fuel',
  receiptUrl: `/api/card-receipts/files/img_1732000000000_${hex(n)}.jpg`, history: [], ...over
});

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
  await db.insert(locations).values([{ id: SEA, name: 'Seattle' }, { id: KENT, name: 'Kent' }]);
  for (const h of HOLDERS) {
    await db.insert(users).values({ id: h.id, username: h.name, displayName: h.name, passwordHash: 'x', role: 'sales_rep' });
    // The third holder's card carries the branch itself (no location on the receipt): the list reads it from there.
    await db.insert(companyCards).values({ id: h.card, label: `C${h.card.slice(-2)}`, issuer: 'amex', lastDigits: h.card.slice(-5), userId: h.id, ...(h.home ? {} : { location: 'Kent' }) });
  }
  await db.insert(receiptCategories).values({ id: CAT, name: 'fuel', label: 'Fuel', order: 0 });
  let n = 1;
  for (const h of HOLDERS) {
    await pg.addExpense(db, hex(n), doc(n, h)); n++;
    await pg.addExpense(db, hex(n), doc(n, h, { status: 'approved' })); n++;
    await pg.addExpense(db, hex(n), doc(n, h, { ask: { to: 'mgr', toName: 'M', by: 'x', byName: 'X', at: new Date('2026-11-06T00:00:00Z'), question: 'q', answer: '', answeredAt: null } })); n++;
  }
});
afterEach(async () => { await client.close(); });

const SW = (...p: string[]) => [CARD_RECEIPTS.APPROVE, ...p];
const view = (permissions: string[], over: Partial<ApprovalViewer> = {}): ApprovalViewer => ({ id: 'mgr', permissions, location: 'Seattle', assignedLocations: [], ...over });
const names = (rows: { merchant?: unknown }[]) => rows.map((r) => String(r.merchant)).sort();

describe('listExpenses waiting with a scope', () => {
  it('a login that holds no Approve reads nothing; accounting and an any-receipt approver read every waiting receipt', async () => {
    const all = await pg.listExpenses(db, { kind: 'waiting' });
    expect(all).toHaveLength(6);
    expect(await pg.listExpenses(db, { kind: 'waiting', scope: { kind: 'none' } })).toEqual([]);
    for (const sw of [[CARD_RECEIPTS.APPROVE_ACCOUNTING], [CARD_RECEIPTS.APPROVE_SECOND_ANY]]) {
      expect(names(await pg.listExpenses(db, { kind: 'waiting', scope: waitingScopeOf(view(SW(...sw))) }))).toEqual(names(all));
    }
  });

  it('a branch manager reads their own branch and the questions put to them; a plain approver only the questions', async () => {
    const branch = await pg.listExpenses(db, { kind: 'waiting', scope: waitingScopeOf(view(SW(CARD_RECEIPTS.APPROVE_SECOND_BRANCH))) });
    // Seattle's two waiting receipts (one with a question to 'mgr'), plus Kent's holder's and the third's questions to 'mgr'.
    expect(names(branch)).toEqual(['M1', 'M3', 'M6', 'M9']);
    const kent = await pg.listExpenses(db, { kind: 'waiting', scope: waitingScopeOf(view(SW(CARD_RECEIPTS.APPROVE_SECOND_BRANCH), { id: 'other', location: ' kent ' })) });
    // Every waiting receipt of Kent's (the third holder has no branch of its own: its card's branch, Kent, counts, as the list shows it).
    expect(names(kent)).toEqual(['M4', 'M6', 'M7', 'M9']);
    const plain = await pg.listExpenses(db, { kind: 'waiting', scope: waitingScopeOf(view(SW())) });
    expect(names(plain)).toEqual(['M3', 'M6', 'M9']);
  });

  it('what the rule then picks is the same with or without the hint, for every kind of viewer', async () => {
    const all = await pg.listExpenses(db, { kind: 'waiting' });
    const mine = (viewer: ApprovalViewer, rows: Record<string, unknown>[]) =>
      names(rows.filter((r) => waitingReason(viewer, { ...r, holderKind: 'staff' } as never)));
    const kinds: string[][] = [[], SW(), SW(CARD_RECEIPTS.APPROVE_ACCOUNTING), SW(CARD_RECEIPTS.APPROVE_SECOND_ANY), SW(CARD_RECEIPTS.APPROVE_SECOND_BRANCH), SW(CARD_RECEIPTS.APPROVE_SECOND_BRANCH, CARD_RECEIPTS.APPROVE_ACCOUNTING)];
    for (const permissions of kinds) {
      for (const viewer of [view(permissions), view(permissions, { id: 'other', location: 'Kent', assignedLocations: ['*'] })]) {
        const narrowed = await pg.listExpenses(db, { kind: 'waiting', scope: waitingScopeOf(viewer) });
        expect(mine(viewer, narrowed)).toEqual(mine(viewer, all));
      }
    }
  });
});
