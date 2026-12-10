/** Relational twins of mapCalendar.mongo.ts; routes retain all permission and scope decisions. */
import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../copy/plan.ts';
import { customers, customerLinks, schedules, visits } from '../schema/customers.ts';
import { locations, users } from '../schema/reference.ts';
import { customerDoc, nonNull, repNameOf } from './customerDoc.ts';
import { appLocalTime } from './writes/schedule.postgres.ts';
import { scheduleClockText, scheduleClockIsString, scheduleClockKind } from './scheduleStart.ts';
import type { CalendarReadQuery } from './types.ts';
import type { Loose } from '../../types/records.ts';

const bytewise = (column: unknown) => sql`${column} collate "C"`;
const castId = (id: string) => {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new Error('Invalid customer id');
  return id.toLowerCase();
};

export async function mapCustomerPins(db: Db): Promise<Loose[]> {
  // Only what a pin carries (a customer row is ~470 bytes, a pin ~150), and every customer's newest visit and visit
  // count worked out in one pass over `visits` instead of two lookups per customer (2026-12-09: a rebuild took ~350 ms).
  const visitStats = db.select({
    customerId: visits.customerId,
    lastVisitAt: sql<string>`max(${visits.visitDate})::text`.as('last_visit_at'),
    visitCount: sql<number>`count(*)::integer`.as('visit_count')
  }).from(visits).groupBy(visits.customerId).as('visit_stats');
  const rows = await db.select({
    c: {
      id: customers.id, company: customers.company, contactName: customers.contactName, city: customers.city,
      geocodePrecision: customers.geocodePrecision, salesRepId: customers.salesRepId, customerType: customers.customerType,
      level: customers.level, status: customers.status, lat: customers.lat, lng: customers.lng
    },
    locationName: locations.name, repUsername: users.username, repDisplayName: users.displayName,
    lastVisitAt: visitStats.lastVisitAt, visitCount: visitStats.visitCount
  }).from(customers).innerJoin(locations, eq(locations.id, customers.locationId))
    .leftJoin(users, eq(users.id, customers.salesRepId)).leftJoin(visitStats, eq(visitStats.customerId, customers.id))
    .where(isNotNull(customers.lat))
    .orderBy(bytewise(customers.company), bytewise(customers.contactName), asc(customers.id));
  return rows.map(r => ({ ...nonNull({ _id: r.c.id, company: r.c.company, contactName: r.c.contactName,
    city: r.c.city, precision: r.c.geocodePrecision, salesRep: r.c.salesRepId,
    salesRepName: repNameOf(r), customerType: r.c.customerType, level: r.c.level, status: r.c.status, location: r.locationName }),
    coordinates: nonNull({ lat: r.c.lat, lng: r.c.lng }), lastVisitAt: r.lastVisitAt ?? null, visitCount: r.visitCount ?? 0 }));
}

export async function mapCustomerRecord(db: Db, id: string): Promise<Loose | null> {
  const [row] = await db.select({ c: customers, locationName: locations.name,
    repUsername: users.username, repDisplayName: users.displayName }).from(customers)
    .innerJoin(locations, eq(locations.id, customers.locationId)).leftJoin(users, eq(users.id, customers.salesRepId))
    .where(eq(customers.id, castId(id)));
  if (!row) return null;
  const doc = customerDoc(row.c, row, { associated: [], notDuplicate: [] }, null);
  return Object.fromEntries(['_id', 'phone', 'email', 'marketingEmail', 'address', 'level', 'modaDisplay', 'modaBinder', 'quickNote', 'salesRep', 'location']
    .filter(key => doc[key] !== undefined).map(key => [key, doc[key]]));
}

export async function duplicateSignals(db: Db): Promise<Loose[]> {
  const [rows, links] = await Promise.all([
    db.select({ _id: customers.id, company: customers.company, phone: customers.phone, email: customers.email })
      .from(customers).orderBy(customers.matchOrder, customers.id),
    db.select().from(customerLinks).where(eq(customerLinks.kind, 'not_duplicate'))
      .orderBy(customerLinks.customerId, customerLinks.position, customerLinks.otherCustomerId)
  ]);
  const separated = new Map<string, string[]>();
  for (const link of links) {
    const list = separated.get(link.customerId) ?? [];
    list.push(link.otherCustomerId); separated.set(link.customerId, list);
  }
  return rows.map(row => ({ ...row, notDuplicateOf: separated.get(row._id) ?? [] }));
}

export async function duplicateCustomers(db: Db, ids: string[]): Promise<Loose[]> {
  if (!ids.length) return [];
  const rows = await db.select({ c: customers, locationName: locations.name,
    repUsername: users.username, repDisplayName: users.displayName }).from(customers)
    .innerJoin(locations, eq(locations.id, customers.locationId)).leftJoin(users, eq(users.id, customers.salesRepId))
    .where(inArray(customers.id, ids.map(castId))).orderBy(customers.id);
  return rows.map(row => {
    const doc = customerDoc(row.c, row, { associated: [], notDuplicate: [] }, null);
    return Object.fromEntries(['_id', 'company', 'contactName', 'phone', 'email', 'status', 'location', 'salesRepName', 'address'].map(key => [key, doc[key]]));
  });
}

export async function calendarEntries(db: Db, { people, start, end, feed = false }: CalendarReadQuery): Promise<Loose[]> {
  const owner = people === '*' ? undefined : people.size ? inArray(schedules.userId, [...people].map(castId)) : sql`false`;
  // MongoDB compares the app's local clock strings lexically, including malformed query bounds.
  const clock = scheduleClockText(), clockKind = scheduleClockKind();
  const rows = await db.select({ s: schedules, company: customers.company, contactName: customers.contactName,
    lat: customers.lat, lng: customers.lng })
    .from(schedules).leftJoin(customers, eq(customers.id, schedules.customerId))
    .where(and(owner, start && end ? and(scheduleClockIsString(), sql`${clock} >= ${start} and ${clock} <= ${end}`) : undefined,
      feed ? ne(schedules.status, 'Cancelled') : undefined))
    .orderBy(...(feed ? [asc(schedules.id)] : [asc(clockKind), asc(clock), asc(schedules.id)]));
  return rows.map(({ s, company, contactName, lat, lng }) => ({
    _id: s.id, userId: s.userId,
    customerId: contactName == null || !s.customerId ? null : {
      _id: s.customerId, company, contactName, ...(feed ? {} : { id: s.customerId, coordinates: { lat, lng } })
    },
    startTime: feed && s.legacyStartTime ? s.legacyStartTime.value : appLocalTime(s.startsAt),
    endTime: feed && s.legacyEndTime ? s.legacyEndTime.value : appLocalTime(s.endsAt), activityType: s.activityType,
    notes: s.notes, status: s.status, linkedVisitId: s.visitId ?? undefined, source: s.source,
    createdAt: s.createdAt, updatedAt: s.updatedAt
  }));
}
