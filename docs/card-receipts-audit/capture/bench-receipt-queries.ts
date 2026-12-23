// CC Receipts query bench on PGlite (Postgres in-process, the real migrations) with synthetic rows. Local only: relative
// numbers, not RDS. Usage (repo root): node docs/card-receipts-audit/capture/bench-receipt-queries.ts [expenseCount]
import { openDb, migrateDb } from '../../../src/db/client.ts';
import { locations, users, roles } from '../../../src/db/schema/reference.ts';
import { companyCards, cardExpenses, cardExpenseHistory, receiptCategories } from '../../../src/db/schema/cardsSuppliers.ts';
import * as pg from '../../../src/db/cardReceipts/postgres.ts';
import { sql } from 'drizzle-orm';

const N = Number(process.argv[2] || 20000);
const hex = (n: number) => n.toString(16).padStart(24, '0');
const url = 'pglite:memory';
const { db, close } = await openDb(url) as any;
await migrateDb(db, url);
const loc = [hex(1), hex(2)];
await db.insert(locations).values([{ id: loc[0], name: 'Seattle' }, { id: loc[1], name: 'Kent' }]);
await db.insert(roles).values({ id: hex(9), name: 'sales_rep', displayName: 'Sales rep' } as any).onConflictDoNothing();
const uid = Array.from({ length: 60 }, (_, i) => hex(100 + i));
await db.insert(users).values(uid.map((id, i) => ({ id, username: `u${i}`, displayName: `Holder ${i}`, passwordHash: 'x', role: 'sales_rep', homeLocationId: loc[i % 2] }) as any));
await db.insert(receiptCategories).values(['fuel', 'meals', 'supplies', 'travel'].map((n, i) => ({ id: hex(50 + i), name: n, label: n, order: i }) as any));
await db.insert(companyCards).values(uid.map((id, i) => ({ id: hex(300 + i), userId: id, label: `HOLD${i}12345`, issuer: i % 3 ? 'amex' : 'encore', lastDigits: '12345' }) as any));
const day = (n: number) => { const d = new Date('2026-12-22T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const merchants = ['Shell', 'Home Depot', 'Costco', 'Chipotle', 'Uline', 'Delta', 'Fastenal', 'Marriott'];
const statuses = ['waiting', 'waiting', 'approved', 'approved', 'approved', 'sent_back', 'missing'];
const rows: any[] = []; const hist: any[] = [];
for (let i = 0; i < N; i++) {
  const ago = Math.floor(rnd() * 730); const d = day(ago); const u = i % 60; const st = statuses[i % statuses.length];
  const id = hex(1_000_000 + i);
  rows.push({ id, userId: uid[u], holderName: `Holder ${u}`, cardId: hex(300 + u), cardLabel: `HOLD${u}12345`, locationId: loc[u % 2], day: d, month: d.slice(0, 7),
    merchant: merchants[i % merchants.length], cents: 1000 + Math.floor(rnd() * 40000), category: st === 'missing' ? null : 'fuel', status: st,
    receiptUrl: st === 'missing' ? '' : `/api/card-receipts/files/${hex(9_000_000 + i)}.jpg`, receiptHash: st === 'missing' ? '' : `h${i}`,
    note: 'Synthetic note', createdAt: new Date(`${d}T10:00:00Z`), updatedAt: new Date(`${d}T10:00:00Z`) });
  const n = 2 + (i % 5);
  for (let p = 0; p < n; p++) hist.push({ expenseId: id, position: p, at: new Date(`${d}T1${p}:00:00Z`), by: `Holder ${u}`, action: p ? 'edited' : 'created', changes: p ? 'Total $41.20 → $42.20; Category Fuel → Meals' : '' });
}
for (let i = 0; i < rows.length; i += 500) await db.insert(cardExpenses).values(rows.slice(i, i + 500));
for (let i = 0; i < hist.length; i += 1000) await db.insert(cardExpenseHistory).values(hist.slice(i, i + 1000));
await db.execute(sql`analyze`);
const time = async (label: string, fn: () => Promise<unknown>, runs = 7) => {
  const t: number[] = []; let out: unknown;
  for (let r = 0; r < runs; r++) { const s = performance.now(); out = await fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  const kb = Buffer.byteLength(JSON.stringify(out)) / 1024;
  console.log(`${label.padEnd(62)} median ${t[Math.floor(runs / 2)].toFixed(1).padStart(7)} ms  rows ${String(Array.isArray(out) ? out.length : '-').padStart(6)}  json ${kb.toFixed(0).padStart(6)} KB`);
  return out;
};
console.log(`PGlite, ${N} expenses over 24 months (${(N / 24).toFixed(0)} a month), ${hist.length} history lines, 60 holders. 7 runs each.\n`);
const ym = day(10).slice(0, 7);
const monthRows = await time('listExpenses month, everyone (View all)', () => pg.listExpenses(db, { kind: 'month', month: ym } as any)) as any[];
await time('listExpenses month, one holder (My receipts)', () => pg.listExpenses(db, { kind: 'month', month: ym, userId: uid[0] } as any));
await time('listExpenses month, a team of 10', () => pg.listExpenses(db, { kind: 'month', month: ym, userIds: uid.slice(0, 10) } as any));
await time('listExpenses waiting (any month)', () => pg.listExpenses(db, { kind: 'waiting' } as any));
await time('listExpenses todo, one holder (any month)', () => pg.listExpenses(db, { kind: 'todo', userId: uid[0] } as any));
await time('listExpenses custom range, 12 months, everyone', () => pg.listExpenses(db, { kind: 'range', from: day(365), to: day(0) } as any));
const noHist = monthRows.map(({ history, ...r }) => r);
console.log(`   month list as sent: ${(Buffer.byteLength(JSON.stringify(monthRows)) / 1024).toFixed(0)} KB; the same without 'history': ${(Buffer.byteLength(JSON.stringify(noHist)) / 1024).toFixed(0)} KB`);
await time('countExpenses month', () => pg.countExpenses(db, { kind: 'month', month: ym } as any).then((n: number) => [n]));
const url1 = `/api/card-receipts/files/${hex(9_000_000 + 7)}.jpg`;
await time('findExpenseByReceipt (the file route, indexed)', () => pg.findExpenseByReceipt(db, url1).then((r: any) => r ? [r] : []));
await time('expensesByReceipt', () => pg.expensesByReceipt(db, url1));
await time('expensesWithReceiptHash (same photo check)', () => pg.expensesWithReceiptHash(db, 'h77'));
await time('usualCategoryRows, one holder', () => pg.usualCategoryRows(db, uid[0]));
await time('findExpense by id', () => pg.findExpense(db, hex(1_000_050)).then((r: any) => r ? [r] : []));
for (const [label, q] of [
  ['month list (everyone)', sql`explain select * from card_expenses where month = ${ym} order by day desc, created_at desc, id desc limit 20000`],
  ['waiting list', sql`explain select * from card_expenses where status = 'waiting' and voided_at is null order by day desc, created_at desc, id desc limit 20000`],
  ['range list', sql`explain select * from card_expenses where day >= ${day(365)} and day <= ${day(0)} order by day desc, created_at desc, id desc limit 20000`],
  ['file lookup', sql`explain select * from card_expenses where receipt_url = ${url1} or more_receipts @> '[{"url":"x"}]'::jsonb`]
] as const) {
  const plan = await db.execute(q); console.log(`\nPlan: ${label}\n` + (plan.rows ?? plan).map((r: any) => '  ' + Object.values(r)[0]).join('\n'));
}
await close?.();
