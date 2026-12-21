/**
 * Lists the Delivery Schedule tickets that share a number, and cancels the proven twins.
 * Dry run unless --apply. Run it BEFORE applying drizzle/0058 (the unique index cannot be
 * built while duplicates exist).
 *
 *   DB_DELIVERIES=postgres DATABASE_URL=… node scripts/delivery-duplicates.ts           # read-only report
 *   DB_DELIVERIES=postgres DATABASE_URL=… node scripts/delivery-duplicates.ts --apply   # cancels the proposed ones
 *
 * Rules and what is never proposed: src/services/deliveryDuplicates.ts. Cancelled, never deleted
 * (restore from Cancelled Orders); each cancel is written to the activity log; stop numbers are
 * closed up afterwards. Needs the Render shell (or any shell with the live DATABASE_URL).
 */
import { findDeliveries, updateDelivery, logDeliveryActivity } from '../src/db/deliveries/index.ts';
import { submittedReportsOn } from '../src/db/dailyReports/index.ts';
import { newId } from '../src/db/ids.ts';
import { applyCleanup, daysToCheck, findDuplicateGroups, findSplitOrders, reportDaysOf } from '../src/services/deliveryDuplicates.ts';
import type { Loose } from '../src/types/records.ts';

const apply = process.argv.includes('--apply');
const tickets = await findDeliveries({ filter: { status: { $ne: 'cancelled' } }, projection: { 'pod.customerSignature': 0, 'pod.driverSignature': 0, 'pod.photos': 0 } });
console.log(`${tickets.length} live tickets read.`);

// Which of the days these tickets are counted on already have a submitted Daily Report?
const inGroups = findDuplicateGroups(tickets).flatMap(g => g.tickets);
const submitted = (await submittedReportsOn(daysToCheck(inGroups))).map(r => ({ location: String(r.location), date: String(r.date) }));
const groups = findDuplicateGroups(tickets, submitted);

const line = (t: Loose) => `   ${t.id}  ${t.deliveryType || 'jobsite'}  ${t.location || '-'}${t.transferDestination ? ` → ${t.transferDestination}` : ''}  ${t.date || 'no day'}  ${t.status}  ${t.customerName || ''}  ${t.numberOfSlabs ?? 0} slabs${t.truckId ? `  ${t.truckId}` : ''}`;

console.log(`\n${groups.length} numbers are on more than one live ticket (${groups.filter(g => g.cancel.length).length} with something to cancel).\n`);
for (const g of groups) {
  console.log(`[${g.kind.toUpperCase()}] ${g.space} # ${g.number}`);
  for (const t of g.tickets) console.log(`${t === g.keep ? ' KEEP  ' : g.cancel.includes(t) ? ' CANCEL' : ' leave '}${line(t)}`);
  for (const r of g.review) console.log(`   ! ${r}`);
}

const splits = findSplitOrders(tickets);
if (splits.length) {
  console.log(`\nFor information (not duplicates): ${splits.length} orders are delivered in parts.`);
  for (const s of splits.slice(0, 40)) console.log(`   ${s.numbers.join('  ·  ')}`);
}

const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, -1);
const result = await applyCleanup(groups, {
  apply,
  cancel: async (t, keeper) => {
    await updateDelivery({ id: t.id }, { status: 'cancelled' });
    await logDeliveryActivity({
      id: newId(), entityType: 'Delivery', entityId: String(t._id), action: 'UPDATE', performedBy: 'script', performedByName: 'Duplicate clean-up',
      performedByRole: null, timestamp: localNow(),
      details: { scope: 'duplicate_cancelled', deliveryId: t.id, keptId: keeper.id, number: t.soNumber || t.invoiceNumber, days: reportDaysOf(t) }
    }).catch(() => {});
  }
});

if (apply) {
  console.log(`\nCancelled ${result.cancelled.length} duplicate tickets.`);
  if (result.cancelled.length) {
    const { renumberAllRuns } = await import('../src/routes/deliveries.ts');
    console.log(`Closed up the stop numbers of ${await renumberAllRuns()} tickets.`);
  }
} else {
  console.log(`\nDRY RUN: would cancel ${result.wouldCancel.length} tickets. Nothing was changed. Add --apply to cancel them.`);
}
process.exit(0);
