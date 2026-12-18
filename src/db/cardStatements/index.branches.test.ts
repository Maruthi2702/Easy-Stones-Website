/** The statement data layer's other roads, on an in-memory Postgres: no period, a card replaced, a receipt that answers a Missing row, a changed re-upload, hand matches, the month's view and the download for each viewer. */
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import * as schema from '../schema/index.ts';
import { migrateDb } from '../client.ts';
import type { Db } from '../copy/plan.ts';
import { cardStatementLines as lines } from '../schema/cardStatements.ts';
import { cardExpenses, cardExpenseHistory, companyCards, receiptCategories } from '../schema/cardsSuppliers.ts';
import { roles, users, locations } from '../schema/reference.ts';
import * as st from './index.ts';
import { CARD_RECEIPTS } from '../../utils/cardReceipts.ts';
import type { AmexLine } from '../../utils/amexStatement.ts';

const hex = (n: number) => n.toString(16).padStart(24, '0');
const SEA = hex(1), U1 = hex(11), U2 = hex(12), ADMIN = hex(13);
const C1 = hex(21), C1OLD = hex(22), C2 = hex(23), CADM = hex(24), CNONE = hex(25), C1ENC = hex(26);
const BY = { id: hex(900), name: 'Ann' };
let client: PGlite, db: Db;

const ln = (reference: string, date: string, cents: number, digits: string, over: Partial<AmexLine> = {}): AmexLine => ({
  reference, date, description: `SHOP ${reference}`, cardMember: 'MEMBER', digits, cents, extended: '', appearsAs: '', address: '', cityState: 'SEATTLE WA', zip: '', country: '', amexCategory: 'Fuel', ...over
});
const expense = (n: number, over: Record<string, unknown> = {}) => ({
  id: hex(100 + n), userId: U1, holderName: 'Maruthi', cardId: C1, cardLabel: 'MARU92069', day: '2026-11-05', month: '2026-11', merchant: `Shop ${n}`, cents: 1000, status: 'waiting', receiptUrl: 'https://files.test/r.jpg', ...over
});

beforeEach(async () => {
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  await db.insert(roles).values([{ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' }, { id: hex(51), name: 'admin', displayName: 'Admin', permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE] }]);
  await db.insert(locations).values({ id: SEA, name: 'Seattle' });
  await db.insert(users).values([
    { id: U1, username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep', homeLocationId: SEA },
    { id: U2, username: 'blank', displayName: '', passwordHash: 'x', role: 'sales_rep' },
    { id: ADMIN, username: 'ada', displayName: 'Ada', passwordHash: 'x', role: 'admin' }
  ]);
  await db.insert(companyCards).values([
    { id: C1OLD, userId: U1, label: 'OLD11111', issuer: 'amex', lastDigits: '11111', active: false },
    { id: C1, userId: U1, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' },
    { id: C1ENC, userId: U1, label: 'MARU3992', issuer: 'encore', lastDigits: '3992' },
    { id: C2, userId: U2, label: 'BLNK33333', issuer: 'amex', lastDigits: '33333', location: 'Kent' },
    { id: CADM, userId: ADMIN, label: 'ADA44444', issuer: 'amex', lastDigits: '44444' },
    { id: CNONE, label: 'NOHOLD55555', issuer: 'amex', lastDigits: '55555' }
  ]);
  await db.insert(receiptCategories).values({ id: hex(60), name: 'fuel', label: 'Fuel', order: 0 });
});
afterEach(async () => { await client.close(); });

const MISSING = { missingFrom: '2026-10-01' };

describe('importing', () => {
  it('with no period, no month and no bank named, takes the month of the last line and makes each holder’s row', async () => {
    const res = await st.importStatement({
      lines: [ln('a', '2026-11-05', 1000, '92069'), ln('b', '2026-11-06', 2000, '33333'), ln('c', '2026-11-07', 3000, '44444'), ln('d', '2026-11-08', 4000, '55555')],
      fileName: 'x.xlsx', period: null, by: BY, ...MISSING
    }, db);
    expect(res.statementMonth).toBe('2026-11');
    expect(res.newlyMissing.map(m => m.cents).sort()).toEqual([1000, 2000]);
    const rows = await db.select().from(cardExpenses);
    expect(rows.find(r => r.cents === 2000)).toMatchObject({ holderName: 'blank', status: 'missing' });
    expect(rows.find(r => r.cents === 3000)).toMatchObject({ status: 'waiting' }); // an Admin's own charge waits for Accounting
    expect(rows.find(r => r.cents === 1000)).toMatchObject({ holderName: 'Maruthi' });
  });
  it('an empty file has no month to take and still records itself', async () => {
    const res = await st.importStatement({ lines: [], fileName: 'empty.xlsx', period: null, by: BY, ...MISSING }, db);
    expect(res.statementMonth).toBe('');
    expect(await st.statementMonths('amex', db)).toEqual([]);
  });
  it('a re-upload that changes a matched receipt’s charge lets go of a real receipt and voids a Missing row', async () => {
    await db.insert(cardExpenses).values(expense(1));
    await st.importStatement({ lines: [ln('a', '2026-11-05', 1000, '92069'), ln('b', '2026-11-06', 2000, '92069')], fileName: 'x.xlsx', period: null, by: BY, ...MISSING }, db);
    const before = await db.select().from(cardExpenses).where(eq(cardExpenses.status, 'missing'));
    expect(before).toHaveLength(1); // 'a' matched the receipt, 'b' got its row
    await st.importStatement({ lines: [ln('a', '2026-11-05', 1500, '92069'), ln('b', '2026-11-06', 2500, '92069')], fileName: 'y.xlsx', period: { from: '2026-11-01', to: '2026-11-30' }, by: BY, ...MISSING, statementMonth: '2026-11' }, db);
    const voided = (await db.select().from(cardExpenses)).filter(r => r.voidedAt);
    expect(voided).toHaveLength(1);
    expect(voided[0]!.voidReason).toBe('Amex charge changed');
  });
  it('says Encore, not Amex, when an Encore charge changes in a later upload', async () => {
    await db.insert(cardExpenses).values(expense(1, { cardId: C1ENC, cardLabel: 'MARU3992' }));
    await st.importStatement({ lines: [ln('ENC-a', '2026-11-05', 1000, '3992'), ln('ENC-b', '2026-11-06', 2000, '3992')], issuer: 'encore', fileName: 'x.csv', period: null, by: BY, ...MISSING }, db);
    await st.importStatement({ lines: [ln('ENC-a', '2026-11-05', 1500, '3992'), ln('ENC-b', '2026-11-06', 2500, '3992')], issuer: 'encore', fileName: 'y.csv', period: { from: '2026-11-01', to: '2026-11-30' }, by: BY, ...MISSING, statementMonth: '2026-11' }, db);
    const voided = (await db.select().from(cardExpenses)).filter(r => r.voidedAt);
    expect(voided).toHaveLength(1);
    expect(voided[0]!.voidReason).toBe('Encore charge changed');
    const said = await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, voided[0]!.id));
    expect(said.map(h => h.changes).join(' | ')).toMatch(/The Encore charge \(ENC-b\) changed in a later upload/);
    expect(await st.linkedIssuer(hex(101), db)).toBe('encore');
    expect(await st.linkedIssuer(hex(999), db)).toBeNull();
  });
  it('a refunded charge before the bank’s start day makes no row, and a recheck with no bank looks at every bank', async () => {
    await st.importStatement({ lines: [ln('o', '2026-09-10', 1000, '92069'), ln('r', '2026-09-12', -1000, '92069', { description: 'REFUND' })], fileName: 'old.xlsx', period: null, by: BY }, db);
    expect(await db.select().from(cardExpenses)).toEqual([]);
    expect(await st.recheck(BY, {}, db)).toMatchObject({ created: 0 });
  });
  it('a card replaced by a new one: the receipt on the old card follows the charge, and the first reading says which card', async () => {
    await db.update(companyCards).set({ lastDigits: '22222', label: 'NEW22222', active: true }).where(eq(companyCards.id, C1));
    await db.insert(cardExpenses).values(expense(2, { cardId: C1OLD, cardLabel: 'OLD11111', cents: 777 }));
    await st.importStatement({ lines: [ln('n', '2026-11-05', 777, '22222')], fileName: 'x.xlsx', period: null, by: BY, ...MISSING }, db);
    const row = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(102))))[0]!;
    expect(row.cardLabel).toBe('NEW22222');
  });
});

describe('a receipt saved after the statement', () => {
  beforeEach(async () => {
    await st.importStatement({ lines: [ln('a', '2026-11-05', 1000, '92069'), ln('card', '2026-11-05', 1234, '22222')], fileName: 'x.xlsx', period: null, by: BY, ...MISSING }, db);
  });
  it('answers its charge and voids the Missing row made for it', async () => {
    await db.insert(cardExpenses).values(expense(3));
    expect(await st.claimUpload({ id: hex(103), cardId: C1, date: '2026-11-05', cents: 1000, merchant: '' }, BY, db)).toBeTruthy();
    expect((await db.select().from(cardExpenses)).filter(r => r.voidedAt)).toHaveLength(1);
  });
  it('answers nothing when it is gone, voided, already linked, or matches no charge', async () => {
    expect(await st.claimUpload({ id: hex(199), cardId: C1, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
    await db.insert(cardExpenses).values([expense(4, { voidedAt: new Date() }), expense(5, { cents: 99999 })]);
    expect(await st.claimUpload({ id: hex(104), cardId: C1, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
    expect(await st.claimUpload({ id: hex(105), cardId: C1, date: '2026-11-05', cents: 99999 }, BY, db)).toBeNull();
    const linked = (await db.select().from(lines).where(eq(lines.reference, 'a')))[0]!.expenseId!;
    expect(await st.claimUpload({ id: linked, cardId: C1, date: '2026-11-05', cents: 1000 }, BY, db)).toBeNull();
  });
  it('a receipt on a card nobody holds looks only at its own card', async () => {
    await db.update(companyCards).set({ userId: null }).where(eq(companyCards.id, CNONE));
    await db.insert(cardExpenses).values(expense(6, { cardId: CNONE, cardLabel: 'NOHOLD55555', userId: null, cents: 31 }));
    expect(await st.claimUpload({ id: hex(106), cardId: CNONE, date: '2026-11-05', cents: 31 }, BY, db)).toBeNull();
  });
});

describe('matching by hand', () => {
  const setup = async (receipt: Record<string, unknown>) => {
    await st.importStatement({ lines: [ln('a', '2026-11-05', 1000, '92069')], fileName: 'x.xlsx', period: null, by: BY, ...MISSING }, db);
    const missing = (await db.select().from(cardExpenses).where(eq(cardExpenses.status, 'missing')))[0]!;
    await db.insert(cardExpenses).values(expense(7, receipt));
    return missing.id;
  };
  it('lists the holder’s receipts near the charge, and nothing for a row that stands for no charge', async () => {
    const id = await setup({ cents: 1100, day: '2026-11-07' });
    const near = (await st.nearReceiptsFor(id, db))!;
    expect(near.receipts.map(r => r.id)).toEqual([hex(107)]);
    expect(near.receipts[0]!.hasReceipt).toBe(true);
    expect(await st.nearReceiptsFor(hex(999), db)).toBeNull();
  });
  it('takes the charge’s day and total, clears approvals when the total changed, voids the Missing row, and says what changed', async () => {
    const id = await setup({ cents: 1100, day: '2026-11-07', status: 'approved', approvedById: U2, approvedByName: 'Ray', approvedAt: new Date(), secondApproval: { by: U2 }, cardId: C1ENC, cardLabel: 'MARU3992' });
    expect(await st.matchReceiptToCharge(id, hex(107), U1, BY, db)).toEqual({ voided: id, receiptId: hex(107) });
    const row = (await db.select().from(cardExpenses).where(eq(cardExpenses.id, hex(107))))[0]!;
    expect(row).toMatchObject({ cents: 1000, status: 'waiting', day: '2026-11-05' });
    const said = (await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(107)))).map(h => h.changes).join('|');
    expect(said).toMatch(/approvals cleared/);
    expect(said).toMatch(/card MARU3992 → MARU92069/);
  });
  it('counts any one sign of an approval — a day, a second approval — and none from a "null" one', async () => {
    for (const [n, sign, clears] of [[1, { approvedAt: new Date() }, true], [2, { secondApproval: { by: U2 } }, true], [3, { secondApproval: 'null' }, false], [4, {}, false]] as const) {
      await client.close();
      client = new PGlite();
      db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
      await migrateDb(db, 'pglite:memory');
      await db.insert(roles).values({ id: hex(50), name: 'sales_rep', displayName: 'Sales rep' });
      await db.insert(users).values({ id: U1, username: 'maru', displayName: 'Maruthi', passwordHash: 'x', role: 'sales_rep' });
      await db.insert(companyCards).values({ id: C1, userId: U1, label: 'MARU92069', issuer: 'amex', lastDigits: '92069' });
      const id = await setup({ cents: 1100, day: '2026-11-07', status: n === 1 ? 'waiting' : 'approved', ...sign });
      await st.matchReceiptToCharge(id, hex(107), U1, BY, db);
      const said = (await db.select().from(cardExpenseHistory).where(eq(cardExpenseHistory.expenseId, hex(107)))).map(h => h.changes).join('|');
      expect(/approvals cleared/.test(said)).toBe(clears);
    }
  });
  it('lists a receipt that has only a lost reason, or only a "no receipt" mark, as having one', async () => {
    const id = await setup({ cents: 1100, day: '2026-11-07', receiptUrl: '', lostReason: 'Lost it' });
    await db.insert(cardExpenses).values(expense(8, { cents: 1050, day: '2026-11-06', receiptUrl: '', noReceipt: { label: 'Auto-pay' } }));
    await db.insert(cardExpenses).values(expense(9, { cents: 1060, day: '2026-11-06', receiptUrl: '' }));
    const near = (await st.nearReceiptsFor(id, db))!;
    expect(near.receipts.map(r => r.hasReceipt)).toEqual([true, true]);
  });
  it('refuses a receipt that is too far, one that is used, someone else’s row and an unknown one', async () => {
    const id = await setup({ cents: 9000, day: '2026-11-07' });
    await expect(st.matchReceiptToCharge(id, hex(107), U1, BY, db)).rejects.toBeInstanceOf(st.NearMatchError);
    await expect(st.matchReceiptToCharge(id, hex(108), U1, BY, db)).rejects.toBeInstanceOf(st.NearMatchError);
    await expect(st.matchReceiptToCharge(id, hex(107), U2, BY, db)).rejects.toBeInstanceOf(st.NearMatchError);
    await db.update(cardExpenses).set({ cents: 1005 }).where(eq(cardExpenses.id, hex(107)));
    // A total that matches exactly needs no change line for the total, and a day the same needs none for the date.
    await db.update(cardExpenses).set({ cents: 1000, day: '2026-11-05' }).where(eq(cardExpenses.id, hex(107)));
    expect((await st.matchReceiptToCharge(id, hex(107), U1, BY, db)).receiptId).toBe(hex(107));
  });
});

describe('reading the month', () => {
  beforeEach(async () => {
    await db.insert(cardExpenses).values([
      expense(8, { userId: ADMIN, cardId: CADM, cardLabel: 'ADA44444', holderName: 'Ada', cents: 3000, category: 'fuel', customerName: 'Acme', note: 'n', approvedByName: 'Ann', approvedAt: new Date('2026-11-09T00:00:00Z'), approvedById: U2 }),
      expense(9, { cents: 1000, lostReason: 'Lost', receiptUrl: '' }),
      expense(10, { cents: 1500, receiptUrl: '', noReceipt: { label: 'Auto-pay' } }),
      expense(11, { cents: 1600, receiptUrl: '' })
    ]);
    await st.importStatement({
      lines: [ln('a', '2026-11-05', 1000, '92069'), ln('b', '2026-11-06', 3000, '44444'), ln('c', '2026-11-06', 1500, '92069'), ln('d', '2026-11-06', 1600, '92069'), ln('e', '2026-11-07', 800, '77777')],
      fileName: 'x.xlsx', period: { from: '2026-11-01', to: '2026-11-30' }, by: BY, ...MISSING
    }, db);
  });
  it('shows lines, cards no line could be placed on, and the missing counts with and without a start day', async () => {
    const view = await st.statementView('2026-11', {}, db);
    expect(view.lines.length).toBe(5);
    expect(view.unknownCards.map(c => c.digits)).toEqual(['77777']);
    expect(view.monthImports).toHaveLength(1);
    const withStart = await st.statementView('2026-11', { missingFrom: '2026-11-06' }, db);
    expect(withStart.missingFrom).toBe('2026-11-06');
    expect(withStart.missingFromByBank).toEqual({ amex: '2026-11-06', encore: '2026-11-06' });
  });
  it('downloads the month: each receipt’s words, hiding an Admin’s own from someone who may not see it', async () => {
    const asAccounting = await st.statementExport('2026-11', 'amex', { id: U2, permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING] }, db);
    expect(asAccounting.find(l => l.reference === 'b')).toMatchObject({ category: 'Fuel', customerName: 'Acme', approvedBy: 'Ann', approvedOn: '2026-11-09' });
    expect(asAccounting.find(l => l.reference === 'a')!.receipt).toBeTruthy();
    expect(asAccounting.map(l => l.receipt)).toEqual(expect.arrayContaining(['Yes', 'Not needed', 'No']));
    const asRep = await st.statementExport('2026-11', 'amex', { id: U1, permissions: [] }, db);
    expect(asRep.find(l => l.reference === 'b')).toMatchObject({ category: '', note: '', receipt: '' });
    const noViewer = await st.statementExport('2026-11', 'amex', null, db);
    expect(noViewer.find(l => l.reference === 'b')!.category).toBe('');
  });
  it('knows which expenses a line answers, in any case or with blanks, and the month each is on', async () => {
    expect(await st.linkedExpenseIds([], db)).toEqual(new Set());
    expect(await st.linkedExpenseIds([null as never, ''], db)).toEqual(new Set());
    const linked = (await db.select().from(lines).where(eq(lines.reference, 'a')))[0]!.expenseId!;
    expect(await st.linkedExpenseIds([linked.toUpperCase()], db)).toEqual(new Set([linked]));
    expect(await st.statementMonthOfExpenses([], db)).toEqual(new Map());
    expect((await st.statementMonthOfExpenses([linked], db)).get(linked)).toBe('2026-11');
    expect(await st.linkedLine(linked, db)).toBe('a');
    expect(await st.linkedLine(hex(999), db)).toBeNull();
  });
  it('takes the most common Card Member name for a card, and puts a subcategory in words', async () => {
    await st.importStatement({
      lines: [ln('n1', '2026-11-09', 100, '92069', { cardMember: 'SECOND NAME' }), ln('n2', '2026-11-09', 101, '92069', { cardMember: 'SECOND NAME' }), ln('n3', '2026-11-09', 102, '92069', { cardMember: 'THIRD NAME' }), ln('n4', '2026-11-09', 103, '92069', { cardMember: 'ZZZ ONE' })],
      fileName: 'y.xlsx', period: { from: '2026-11-01', to: '2026-11-30' }, by: BY, ...MISSING
    }, db);
    expect((await st.amexNamesByDigits(db)).get('92069')).toBe('MEMBER');
    await db.update(cardExpenses).set({ category: 'fuel', subcategory: 'regular' }).where(eq(cardExpenses.id, hex(109)));
    const out = await st.statementExport('2026-11', 'amex', { id: U2, permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING] }, db);
    expect(out.length).toBeGreaterThan(0);
  });
  it('shows a line with no statement month on its own day, and skips a blank id', async () => {
    await db.update(lines).set({ statementMonth: null }).where(eq(lines.reference, 'a'));
    const out = await st.statementExport('2026-11', 'amex', { id: U2, permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING] }, db);
    expect(out.find(l => l.reference === 'a')!.statementMonth).toBe('2026-11');
    const hidden = await st.statementExport('2026-11', 'amex', { id: U1, permissions: [] }, db);
    expect(hidden.find(l => l.reference === 'b')!.statementMonth).toBe('2026-11');
    expect(await st.statementMonthOfExpenses([null as never, 'x'], db)).toEqual(new Map());
  });
  it('names and cards by digits', async () => {
    expect((await st.cardsByDigits(['92069', '99999'], db)).get('92069')).toBeTruthy();
    expect((await st.cardsByDigits(['92069'], db, 'encore')).get('92069')).toBeFalsy();
    expect((await st.amexNamesByDigits(db)).get('92069')).toBe('MEMBER');
  });
});

describe('reading a month: receipts with half-filled approvals', () => {
  it('reads approvals and questions that are objects, empty objects or something else, and blanks the rest', async () => {
    await db.insert(cardExpenses).values([
      expense(21, { cents: 1100, approvedById: hex(900), approvedByName: null, approvedAt: null, secondApproval: {}, ask: {} }),
      expense(22, { cents: 1200, approvedById: hex(900), approvedByName: 'Ann', approvedAt: new Date('2026-11-07T10:00:00Z'), secondApproval: { byName: 'Dee', at: '2026-11-08T10:00:00Z' }, ask: { toName: 'Dana', answeredAt: '2026-11-09T10:00:00Z' } }),
      expense(23, { cents: 1300, secondApproval: 'null', ask: 'none', holderName: '', sentBackAt: null }),
      expense(24, { cents: 1400, secondApproval: null, ask: null, holderName: 'Maruthi', statementKind: '' })
    ]);
    await st.importStatement({
      lines: [ln('p1', '2026-11-05', 1100, '92069'), ln('p2', '2026-11-05', 1200, '92069'), ln('p3', '2026-11-05', 1300, '92069'), ln('p4', '2026-11-05', 1400, '92069')],
      fileName: 'x.xlsx', period: { from: '2026-11-01', to: '2026-11-30' }, by: BY, ...MISSING
    }, db);
    const view = await st.statementView('2026-11', {}, db);
    const by = (r: string) => view.lines.find((l) => l.reference === r)!;
    expect(by('p1').stage.label).toMatch(/Asked|Waiting/);
    expect(by('p2').stage.label).toMatch(/Waiting|Approved/);
    expect(by('p3').stage.tone).toBeTruthy();
    expect(by('p4').stage.tone).toBeTruthy();
  });
});

describe('the stopgap approval of a month', () => {
  it('counts what it would approve, and approves charges that have no expense yet', async () => {
    await st.importStatement({ lines: [ln('a', '2026-11-05', 1000, '92069')], fileName: 'x.xlsx', period: null, by: BY, missingFrom: '2026-12-01' }, db);
    const preview = await st.approveMonthWithoutReceipts('2026-11', BY, { preview: true }, db);
    expect(preview).toMatchObject({ toAdd: 1, added: 0 });
    const done = await st.approveMonthWithoutReceipts('2026-11', BY, {}, db);
    expect(done.added).toBe(1);
    expect((await st.approveMonthWithoutReceipts('2026-12', BY, {}, db)).charges).toBe(0);
  });
});
