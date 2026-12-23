// Dashboard query bench on PGlite (Postgres in-process) with synthetic rows. Local-only, relative numbers.
// Usage (repo root): node docs/dashboard-audit/capture/bench-dashboard-queries.ts [visitCount]
import { openDb, migrateDb } from '../../../src/db/client.ts';
import { customers, visits, resources, visitFollowUpEvents } from '../../../src/db/schema/customers.ts';
import { locations, users, roles, resourceFamilies, resourceTypes } from '../../../src/db/schema/reference.ts';
import { dashboardVisits, dashboardResources, dashboardRollups } from '../../../src/db/customers/dashboard.postgres.ts';
import { followUpsInView, withStatus, followUpCounts } from '../../../src/utils/followUpList.ts';
import { sql } from 'drizzle-orm';

const N = Number(process.argv[2] || 20000);
const hex = (n: number) => n.toString(16).padStart(24, '0');
const url = 'pglite:memory';
const { db, close } = await openDb(url) as any;
await migrateDb(db, url);
const locIds = [hex(1), hex(2)];
await db.insert(locations).values([{ id: locIds[0], name: 'Seattle' }, { id: locIds[1], name: 'Kent' }]);
await db.insert(roles).values({ id: hex(9), name: 'sales_rep', displayName: 'Sales rep' } as any).onConflictDoNothing().catch((e: any) => { console.error('roles', e.cause?.message || e.message); });
const userIds = Array.from({ length: 30 }, (_, i) => hex(100 + i));
await db.insert(users).values(userIds.map((id, i) => ({ id, username: `rep${i}`, displayName: `Rep ${i}`, passwordHash: 'x', role: 'sales_rep', homeLocationId: locIds[i % 2] }) as any)).catch((e: any) => { console.error('users insert', e.cause?.message || e.message); process.exit(1); });
const custIds = Array.from({ length: 2000 }, (_, i) => hex(10000 + i));
for (let i = 0; i < custIds.length; i += 500) {
  await db.insert(customers).values(custIds.slice(i, i + 500).map((id, k) => ({ id, company: `Company ${i + k}`, contactName: 'Contact', email: `c${i + k}@example.test`, locationId: locIds[(i + k) % 2], city: 'Seattle' }) as any));
}
const day = (n: number) => { const d = new Date('2026-12-22T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rows: any[] = [];
for (let i = 0; i < N; i++) {
  const ago = Math.floor(rnd() * 730); const fu = rnd() < 0.3;
  rows.push({ id: hex(1_000_000 + i), customerId: custIds[i % custIds.length], position: i, visitDate: day(ago), visitType: 'Phone Call',
    notes: 'Synthetic note '.repeat(4), outcome: rnd() < 0.2 ? 'quote sent' : '', followUp: fu ? 'Call back' : '', followUpDate: fu ? day(ago - 5) : null,
    createdById: userIds[i % userIds.length], createdByName: `Rep ${i % 30}`, createdAt: `${day(ago)}T10:00:00.000` });
}
for (let i = 0; i < rows.length; i += 1000) await db.insert(visits).values(rows.slice(i, i + 1000));
await db.insert(resourceFamilies).values({ id: hex(7), name: 'other', label: 'Other' } as any).onConflictDoNothing();
await db.insert(resourceTypes).values({ id: hex(8), name: 'Samples', label: 'Samples', family: 'other' } as any).onConflictDoNothing();
const res: any[] = rows.filter((_, i) => i % 5 === 0).map((v, i) => ({ id: hex(5_000_000 + i), customerId: v.customerId, position: i, resourceType: 'Samples', resourceDate: v.visitDate, uploadedById: v.createdById, createdAt: v.createdAt, description: 'Samples', title: 'Samples', qty: 1 }));
for (let i = 0; i < res.length; i += 1000) await db.insert(resources).values(res.slice(i, i + 1000)).catch((e: any) => { console.error('resources insert', e.cause?.message || e.message); process.exit(1); });
await db.execute(sql`analyze`);
let queries = 0;
const time = async (label: string, fn: () => Promise<unknown>, runs = 5) => {
  const t: number[] = []; let out: unknown;
  for (let r = 0; r < runs; r++) { const s = performance.now(); out = await fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  const bytes = Buffer.byteLength(JSON.stringify(out));
  console.log(`${label.padEnd(58)} median ${t[Math.floor(runs / 2)].toFixed(0).padStart(5)} ms  min ${t[0].toFixed(0).padStart(5)} ms  rows ${Array.isArray(out) ? out.length : '-'}  json ${(bytes / 1024).toFixed(0)} KB`);
  return out;
};
const team = new Set(userIds.slice(0, 10));
const today = '2026-12-22';
console.log(`PGlite, ${N} visits, ${res.length} resources, ${custIds.length} customers, 30 reps (team of 10). 5 runs each.`);
for (const [who, people] of [['one rep', new Set([userIds[0]])], ['team of 10', team], ['everyone (*)', '*']] as const) {
  console.log(`-- ${who}`);
  await time(`visits Today`, () => dashboardVisits(db, { people: people as any, startDate: new Date(`${today}T00:00:00Z`), endDate: new Date(`${today}T23:59:59Z`) }));
  await time(`visits 30 days`, () => dashboardVisits(db, { people: people as any, startDate: new Date(`${day(30)}T00:00:00Z`), endDate: new Date(`${today}T23:59:59Z`) }));
  const fu = await time(`follow-up read (filterType=followup, all time)`, () => dashboardVisits(db, { people: people as any, startDate: null, endDate: null, filterType: 'followup' })) as any[];
  const inView = followUpsInView(fu, { range: '1day', from: '', to: '' } as any, today);
  console.log(`   of which are follow-ups: ${fu.filter((v) => v.followUp || v.followUpDate).length}; in Today's view: ${inView.length}; pending ${withStatus(inView, 'pending').length}`);
  await time(`rollups Today`, () => dashboardRollups(db, { people: people as any, startDate: new Date(`${today}T00:00:00Z`), endDate: new Date(`${today}T23:59:59Z`), today, userId: userIds[0] }));
  await time(`resources 30 days`, () => dashboardResources(db, { people: people as any, startDate: new Date(`${day(30)}T00:00:00Z`), endDate: new Date(`${today}T23:59:59Z`) }));
}
const plan = await db.execute(sql`explain select count(*) from visits where coalesce(created_by_id, created_by_customer_id) in (${sql.join([...team].map((t) => sql`${t}`), sql`, `)}) and visit_date >= ${day(30)}`);
console.log('\nPlan for the team visit scope:\n' + (plan.rows ?? plan).map((r: any) => Object.values(r)[0]).join('\n'));
void counts(); function counts() { return followUpCounts; }
await close?.();
