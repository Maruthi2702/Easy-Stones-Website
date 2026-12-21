/**
 * Finds the tickets that share a number today, before the unique index (drizzle/0058) can be built,
 * and says what a clean-up would cancel. Pure: the script (scripts/delivery-duplicates.ts) reads
 * the tickets, asks which days are submitted, prints this, and only with --apply cancels.
 *
 * Rules (the owner's: only live tickets count; a cancelled one never blocks; a /1 /2 suffix
 * makes a different number, so 48213 and 48213-1 are never duplicates of each other):
 *  - A group is two or more live tickets in one number space with the same number
 *    (src/utils/deliveryNumber.ts).
 *  - **Twins** (same customer, address, day and slabs; for a transfer, the same From and To) get
 *    a keeper and the rest are proposed for cancelling. The keeper is the one that is completed
 *    or has a proof of delivery, else the one with a driver and a day, else the oldest.
 *  - A ticket that is completed, has a signed proof, or was received is **never** proposed for
 *    cancelling. Two of those in one group, or a group that isn't twins, is left for a person.
 *  - A ticket on a day whose Daily Report is already submitted is listed, never proposed: cancelling
 *    it would make the signed-off report disagree with the board.
 *  - Cancel, never delete: the ticket stays and can be restored.
 */
import type { Loose } from '../types/records.ts';
import { isLive, numberSpaceOf, splitPart, ticketNumberKey, ticketNumberText, type NumberSpace } from '../utils/deliveryNumber.ts';

export type DayAtBranch = { location: string; date: string };

export type DuplicateGroup = {
  space: NumberSpace;
  key: string;
  number: string;
  tickets: Loose[];
  /** twins = the same job entered twice; differs = same number on different jobs (a person decides). */
  kind: 'twins' | 'differs';
  keep: Loose | null;
  cancel: Loose[];
  /** Why nothing (or not everything) is proposed. */
  review: string[];
};

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** The days of the Daily Reports a ticket is counted on: its ship day at its branch, a transfer's arrival day at the destination. */
export function reportDaysOf(t: Loose): DayAtBranch[] {
  const days: DayAtBranch[] = [];
  if (t.location && t.date) days.push({ location: t.location, date: t.date });
  if (t.deliveryType === 'transfer' && t.transferDestination && t.expectedArrivalDate) days.push({ location: t.transferDestination, date: t.expectedArrivalDate });
  return days;
}

export const isProtected = (t: Loose): boolean => t.status === 'completed' || Boolean(t.pod?.verified) || Boolean(t.receivedAt);

const sameJob = (a: Loose, b: Loose): boolean => (a.deliveryType === 'transfer' || b.deliveryType === 'transfer'
  ? a.deliveryType === b.deliveryType && norm(a.location) === norm(b.location) && norm(a.transferDestination) === norm(b.transferDestination)
  : norm(a.customerName) === norm(b.customerName) && norm(a.address) === norm(b.address)
    && String(a.date || '') === String(b.date || '') && Number(a.numberOfSlabs || 0) === Number(b.numberOfSlabs || 0));

/** Higher = more worth keeping. */
const keepScore = (t: Loose): number =>
  (t.pod?.verified ? 8 : 0) + (t.status === 'completed' ? 4 : 0) + (t.truckId ? 2 : 0) + (t.date ? 1 : 0);

const age = (t: Loose) => `${t.createdAt ? new Date(t.createdAt).toISOString() : ''}|${t.id}`;

export function findDuplicateGroups(tickets: Loose[], submitted: DayAtBranch[] = []): DuplicateGroup[] {
  const submittedKeys = new Set(submitted.map(d => `${d.location}|${d.date}`));
  const groups = new Map<string, Loose[]>();
  for (const t of tickets) {
    if (!isLive(t.status)) continue;
    const key = ticketNumberKey(t);
    if (!key) continue;
    const id = `${numberSpaceOf(t.deliveryType)}|${key}`;
    groups.set(id, [...(groups.get(id) || []), t]);
  }

  const out: DuplicateGroup[] = [];
  for (const [id, list] of groups) {
    if (list.length < 2) continue;
    const [space, ...rest] = id.split('|');
    const sorted = [...list].sort((a, b) => keepScore(b) - keepScore(a) || age(a).localeCompare(age(b)));
    const review: string[] = [];
    const twins = sorted.every(t => sameJob(t, sorted[0]));
    const group: DuplicateGroup = {
      space: space as NumberSpace, key: rest.join('|'), number: ticketNumberText(sorted[0]), tickets: sorted,
      kind: twins ? 'twins' : 'differs', keep: null, cancel: [], review
    };
    if (!twins) {
      review.push('Same number on different jobs (a different customer, address, day or size). A person has to look.');
    } else if (sorted.filter(isProtected).length > 1) {
      review.push('More than one of these is completed, signed for or received. Cancelling would lose a real record, so a person has to look.');
    } else {
      group.keep = sorted[0];
      for (const t of sorted.slice(1)) {
        if (isProtected(t)) { review.push(`${t.id} is completed, signed for or received, so it is never cancelled here.`); continue; }
        const days = reportDaysOf(t).filter(d => submittedKeys.has(`${d.location}|${d.date}`));
        if (days.length) {
          review.push(`${t.id} is counted on a submitted Daily Report (${days.map(d => `${d.location} ${d.date}`).join(', ')}). Reopen that day first, or leave it.`);
          continue;
        }
        group.cancel.push(t);
      }
    }
    out.push(group);
  }
  return out.sort((a, b) => a.number.localeCompare(b.number));
}

/** Numbers that are parts of one order (48213, 48213-1, 48213-2 all live): worth a look, never a duplicate. */
export function findSplitOrders(tickets: Loose[]): { base: string; numbers: string[] }[] {
  const byBase = new Map<string, Set<string>>();
  for (const t of tickets) {
    if (!isLive(t.status) || numberSpaceOf(t.deliveryType) !== 'order') continue;
    const key = ticketNumberKey(t);
    if (!key) continue;
    const { base } = splitPart(key);
    if (!/\d/.test(base)) continue;
    byBase.set(base, (byBase.get(base) || new Set()).add(ticketNumberText(t)));
  }
  return [...byBase].filter(([, nums]) => nums.size > 1).map(([base, nums]) => ({ base, numbers: [...nums].sort() })).sort((a, b) => a.base.localeCompare(b.base));
}

/** Every Daily Report day the groups' tickets are counted on (what the script asks "is it submitted?" about). */
export const daysToCheck = (tickets: Loose[]): DayAtBranch[] => {
  const seen = new Map<string, DayAtBranch>();
  for (const t of tickets) for (const d of reportDaysOf(t)) seen.set(`${d.location}|${d.date}`, d);
  return [...seen.values()];
};

/**
 * Cancels what the groups propose, one ticket at a time, through `cancel` (the script passes the
 * data layer's update). With `apply` false it changes nothing and says what it would.
 */
export async function applyCleanup(
  groups: DuplicateGroup[],
  { apply, cancel }: { apply: boolean; cancel: (ticket: Loose, keeper: Loose) => Promise<void> }
): Promise<{ cancelled: string[]; wouldCancel: string[] }> {
  const cancelled: string[] = [];
  const wouldCancel: string[] = [];
  for (const g of groups) {
    if (!g.keep) continue;
    for (const t of g.cancel) {
      if (!apply) { wouldCancel.push(t.id); continue; }
      await cancel(t, g.keep);
      cancelled.push(t.id);
    }
  }
  return { cancelled, wouldCancel };
}
