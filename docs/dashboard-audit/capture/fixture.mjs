// Synthetic data for the Dashboard audit (made-up names, no production data).
// Used by capture.mjs. Deterministic: the same seed gives the same rows.
export const TODAY = '2026-12-22';
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pad = (n) => String(n).padStart(2, '0');
const dayAdd = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const oid = (n) => n.toString(16).padStart(24, '0');

export const people = [
  { _id: oid(1), username: 'alex', displayName: 'Alex Stone', role: 'manager', location: 'Seattle', assignedLocations: ['Seattle'], isSalesRep: true },
  { _id: oid(2), username: 'priya', displayName: 'Priya Raman', role: 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], isSalesRep: true },
  { _id: oid(3), username: 'marco', displayName: 'Marco Delgado', role: 'sales_rep', location: 'Seattle', assignedLocations: ['Seattle'], isSalesRep: true },
  { _id: oid(4), username: 'dana', displayName: 'Dana Whitfield-Okonkwo', role: 'sales_rep', location: 'Kent', assignedLocations: ['Kent'], isSalesRep: true },
  { _id: oid(5), username: 'sam', displayName: 'Sam Lee', role: 'sales_rep', location: 'Kent', assignedLocations: ['Kent', 'Seattle'], isSalesRep: true },
  { _id: oid(6), username: 'jo', displayName: 'Jo Park', role: 'sales_rep', location: 'Kent', assignedLocations: ['Kent'], isSalesRep: true, isActive: false }
];
const companies = ['Northwest Granite & Quartz Fabrication LLC', 'Puget Sound Countertops', 'Cascade Kitchen + Bath Design Studio', 'Evergreen Stoneworks',
  'Rainier Remodeling', 'Harborview Builders', 'Bellingham Custom Cabinetry and Stone Interiors International', 'Tacoma Tile & Top', 'Summit Homes', 'Olympic Fabricators',
  'Lakeside Interiors', 'Ridgeline Contractors', 'Bluewater Design Co.', 'Pinecrest Kitchens', 'Sound Surfaces'];
const contacts = ['Maya Chen', 'Luis Ortega', 'Hannah Brooks', 'Omar Haddad', 'Grace Kim', 'Ben Carter', 'Ana Silva', 'Tom Nguyen'];
const cities = ['Seattle', 'Kent', 'Tacoma', 'Bellevue', 'Everett', 'Renton', 'Puyallup'];
export const customers = companies.map((company, i) => ({ _id: oid(100 + i), company, contactName: contacts[i % contacts.length], city: cities[i % cities.length], location: i % 2 ? 'Kent' : 'Seattle' }));
const types = ['Scheduled in Person Sales Meeting', 'Phone Call', 'Drop by Visit', 'Follow up Notes', 'Quick Note'];
export const visitTypes = [
  ['Quick Note', 'Quick note', 'none'], ['Follow up Notes', 'Follow-up notes', 'always'], ['Scheduled in Person Sales Meeting', 'Scheduled in-person sales meeting', 'optional'],
  ['Drop by Visit', 'Drop-by visit', 'optional'], ['Phone Call', 'Phone call', 'optional']
].map(([name, label, followUp], order) => ({ _id: `t${order}`, name, label, order, active: true, system: true, fields: { notes: 'optional', outcome: 'optional', followUp } }));
const notes = ['Walked the showroom with the owner; interested in Calacatta Lincoln for two kitchens.',
  'Dropped off 6 samples. They want pricing on Luxe collection by Friday.',
  'Quick call. No answer, left a voicemail.',
  'Talked through the September price change and the new hold policy. They asked about lead times for the Prestige line and whether we can deliver to the Tacoma job site on Saturdays, which we normally do not do.',
  'Bid sent for a 14-unit townhome project.', ''];
const outcomes = ['Quote requested', 'Order placed', 'Needs samples', '', 'Not interested this quarter'];

export function visitsFor(nDays = 120, perDay = 9) {
  seed = 7; const out = []; let n = 0;
  for (let d = 0; d < nDays; d++) {
    const date = dayAdd(TODAY, -d); const count = d === 0 ? 14 : Math.floor(rnd() * perDay) + 2;
    for (let k = 0; k < count; k++) {
      const who = pick(people); const c = pick(customers); const fu = rnd() < 0.35;
      const fuDate = fu ? dayAdd(date, Math.floor(rnd() * 21) - 3) : undefined;
      const done = fu && fuDate < TODAY && rnd() < 0.5;
      out.push({ _id: oid(10000 + n++), customerId: c._id, company: c.company, contactName: c.contactName, customerName: `${c.company} - ${c.contactName}`,
        location: c.location, city: c.city, createdBy: who._id, createdByName: who.displayName, date, createdAt: `${date}T${pad(8 + (k % 9))}:${pad(k * 7 % 60)}:00.000`,
        purpose: pick(types), notes: pick(notes), outcome: pick(outcomes),
        ...(fu ? { followUp: pick(['Send revised quote', 'Call back about samples', 'Confirm template date']), followUpDate: fuDate } : {}),
        ...(done ? { followUpDoneOn: fuDate, followUpDoneAt: `${fuDate}T10:00:00.000`, followUpDoneByName: who.displayName } : {}),
        followUpHistory: [] });
    }
  }
  return out;
}
export function resourcesFrom(visits) {
  return visits.filter((_, i) => i % 4 === 0).map((v, i) => ({ _id: oid(50000 + i), customerId: v.customerId, company: v.company, contactName: v.contactName,
    customerName: v.customerName, customerLocation: v.location, date: v.date, createdAt: v.createdAt, uploadedBy: v.createdBy, uploadedByName: v.createdByName,
    resourceType: pick(['display_tower', 'sample_binder', 'tabletop', 'samples']), description: pick(['Moda Luxe binder', 'Display tower (Signature)', '8 samples']),
    qty: 1 + (i % 5), notes: i % 3 ? '' : 'Placed near the front desk.', status: 'Active' }));
}
export const resourceTypes = [
  { _id: 'r1', name: 'display_tower', label: 'Display towers', order: 0, active: true, system: true, family: 'tower' },
  { _id: 'r2', name: 'sample_binder', label: 'Sample binders', order: 1, active: true, system: true, family: 'binder' },
  { _id: 'r3', name: 'tabletop', label: 'Tabletop display', order: 2, active: true, system: true, family: 'tabletop' },
  { _id: 'r4', name: 'samples', label: 'Samples', order: 3, active: true, system: true, family: 'samples' }];
export const resourceFamilies = ['tower', 'binder', 'tabletop', 'samples', 'other'].map((name, i) => ({ _id: `f${i}`, name, label: name[0].toUpperCase() + name.slice(1), order: i, active: true, system: true }));
export function schedulesFor() {
  const out = []; let n = 0;
  for (let d = -3; d < 10; d++) {
    const date = dayAdd(TODAY, d);
    for (let k = 0; k < (d === 0 ? 7 : 3); k++) {
      const c = customers[(n * 3) % customers.length]; const h = 8 + k;
      out.push({ _id: oid(70000 + n++), userId: people[0]._id, ownerName: people[0].displayName, customerId: { _id: c._id, company: c.company, contactName: c.contactName },
        title: c.company, startTime: `${date}T${pad(h)}:00:00.000`, endTime: `${date}T${pad(h)}:30:00.000`, activityType: k % 3 ? 'Visit' : 'Call', notes: k === 1 ? 'Bring Luxe binder' : '', status: 'Scheduled' });
    }
  }
  return out;
}
export function visitsDue() {
  const items = customers.slice(0, 6).map((c, i) => ({ customerId: c._id, company: c.company, contactName: c.contactName, city: c.city, level: `Level ${1 + (i % 3)}`,
    location: c.location, weeks: 2, source: 'level', status: i < 2 ? 'overdue' : 'due', dueOn: dayAdd(TODAY, i - 2), daysOverdue: i < 2 ? 3 - i : 0, plannedOn: '' }));
  return { today: TODAY, canViewTeam: true, people: [{ id: people[0]._id, name: people[0].displayName, branch: 'Seattle', today: TODAY, week: { start: '2026-12-20', end: '2026-12-26' },
    you: true, canRemind: false, onLeave: false, daysOff: [], summary: { target: 9, done: 3, overdue: 2, planned: 1, left: 6, unplanned: 5 },
    lastWeek: { target: 9, done: 7, onLeave: false, missed: [] }, items, notDue: 12 }] };
}
