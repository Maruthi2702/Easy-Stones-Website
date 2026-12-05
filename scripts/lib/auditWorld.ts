/**
 * A small world for the write audit: a branch, two customers and one of each thing a route can be asked to change, made
 * through the app's own routes (so every row is one the app itself would write). Without it, a made-up id answers "not
 * found" and the write path behind it is never reached.
 *
 *   seedWorld(app)   → World { ids, values, report }
 *   idFor(world, route, param)      the id a `:param` of this route should be
 *   fieldValue(world, name)         the value a body field of this name should hold, if the world has one
 *   bodyOverride(world, method, route)   a whole body for a route whose handler reads it in a way the scan can't
 *
 * Every step is allowed to fail (the report says which and why): a later step that needs it is skipped and its routes fall
 * back to made-up ids, exactly as before.
 */
import { locationRecordFromValues, emptyLocationValues } from '../../src/utils/locationForm.ts';
import type { AuditServer } from './auditServer.ts';

export type World = {
  ids: Record<string, string>;
  /** A body field's name → a value that exists in this world. */
  values: Record<string, unknown>;
  report: Array<{ step: string; status: number; ok: boolean; note: string }>;
  adminId: string;
  /** id → the version a record is at now (Accounting refuses a change made on an older one). Refreshed by `refreshVersions`. */
  versions: Record<string, number>;
};

const DAY = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const j = (text: string): any => { try { return JSON.parse(text); } catch { return {}; } };

/** The first id a create answered with: the record itself, or the one wrapped in its name. */
function idIn(body: any): string {
  if (!body || typeof body !== 'object') return '';
  const direct = body._id ?? body.id;
  if (typeof direct === 'string' && direct) return direct;
  for (const v of Object.values(body)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = (v as any)._id ?? (v as any).id;
      if (typeof inner === 'string' && inner) return inner;
    }
  }
  return '';
}

export async function seedWorld(app: AuditServer): Promise<World> {
  const ids: Record<string, string> = {};
  const report: World['report'] = [];
  const adminId = app.adminId;
  const reading = () => ({ lat: 47.6062, lng: -122.3321, accuracyM: 20, takenAtMs: Date.now(), device: 'computer' });

  /** One create. `as` names what it makes; a body or path may read earlier ids. */
  const step = async (name: string, method: string, path: string | (() => string), body: unknown, as?: string) => {
    let p: string;
    try { p = typeof path === 'function' ? path() : path; } catch { report.push({ step: name, status: 0, ok: false, note: 'skipped: an earlier step made nothing' }); return; }
    if (p.includes('undefined') || p.includes('/:')) { report.push({ step: name, status: 0, ok: false, note: 'skipped: an earlier step made nothing' }); return; }
    const r = await app.call(method, p, typeof body === 'function' ? (body as () => unknown)() : body);
    const ok = r.status < 300;
    if (ok && as) {
      const made = j(r.text); const id = idIn(made); if (id) ids[as] = id;
      const nm = made?.name ?? Object.values(made ?? {}).map((v: any) => v?.name).find((v) => typeof v === 'string'); if (typeof nm === 'string') ids[`${as}Name`] = nm;
    }
    report.push({ step: name, status: r.status, ok, note: ok ? '' : r.text.replace(/\s+/g, ' ').slice(0, 140) });
  };
  const need = (k: string) => () => { if (!ids[k]) throw new Error(k); return ids[k]; };
  const at = (k: string, tail: string) => () => `${need(k)()}${tail}`;

  // ── places and lists ────────────────────────────────────────────────
  for (const [name, code] of [['Seattle', 'SEA'], ['Portland', 'PDX']] as const) {
    await step(`location ${name}`, 'POST', '/api/admin/locations', locationRecordFromValues({ ...emptyLocationValues(), fullName: `Easy Stones - ${name}`, name, shortCode: code, street: '1 Main St', city: name, state: name === 'Seattle' ? 'WA' : 'OR', zip: '98101' }), name === 'Seattle' ? 'location' : 'location2');
  }
  await step('resource family', 'POST', '/api/resource-families', { label: 'Display towers' }, 'family');
  await step('resource type', 'POST', '/api/resource-types', { label: 'Moda Tower', family: 'Display towers' }, 'resourceType');
  await step('visit type', 'POST', '/api/visit-types', { label: 'Quick note', fields: { notes: true, outcome: false, followUp: 'none' } }, 'visitType');
  await step('visit type 2', 'POST', '/api/visit-types', { label: 'Scheduled in-person sales meeting', fields: { notes: true, outcome: true, followUp: 'optional' } }, 'visitType2');

  // ── customers ───────────────────────────────────────────────────────
  const customer = (company: string) => ({ company, name: company, contactName: 'Pat Audit', email: `${company.replace(/\W/g, '').toLowerCase()}@audit.test`, phone: '2065550100', location: 'Seattle', type: 'Fabricator' });
  await step('customer', 'POST', '/api/customers', customer('Audit Co'), 'customer');
  await step('customer 2', 'POST', '/api/customers', customer('Second Audit Co'), 'customer2');
  await step('contact', 'POST', () => `/api/customers/${need('customer')()}/contacts`, { name: 'Sam Audit', email: 'sam@audit.test', phone: '2065550101' }, 'contact');
  await step('visit', 'POST', () => `/api/customers/${need('customer')()}/visits`, () => ({ purpose: 'Quick note', date: DAY(-1), notes: 'Audit visit', loggedFrom: reading() }), 'visit');
  await step('resource', 'POST', () => `/api/customers/${need('customer')()}/resources`, () => ({ title: 'Audit tower', type: 'Moda Tower', date: DAY(-1), loggedFrom: reading() }), 'resource');
  await step('schedule entry', 'POST', '/api/schedule', () => ({ customerId: need('customer')(), date: DAY(1), startTime: `${DAY(1)}T10:00:00.000`, endTime: `${DAY(1)}T10:30:00.000`, type: 'Visit', title: 'Audit stop' }), 'schedule');

  // ── operations ──────────────────────────────────────────────────────
  await step('lost sale', 'POST', '/api/lost-sales', { customerName: 'Audit Co', productName: 'Calacatta', slabsCount: 2, sfPerSlab: 50, pricePerSf: 20, location: 'Seattle', reason: 'Out of Stock' }, 'lostSale');
  await step('check-in', 'POST', '/api/checkin', { name: 'Audit Visitor', phone: '2065550102', location: 'Seattle', visitType: 'office' }, 'checkin');
  await step('truck', 'POST', '/api/trucks', { name: 'Audit truck', location: 'Seattle' }, 'truck');
  await step('payment', 'POST', '/api/payments-received', () => ({ id: '6b0000000000000000000a01', location: 'Seattle', date: DAY(-1), customerId: need('customer')(), customerName: 'Audit Co', method: 'cash', amount: '125.00' }), 'payment');
  await step('delivery', 'POST', '/api/deliveries', () => ({ id: 'AUDIT-D1', ticketType: 'delivery', deliveryType: 'jobsite', location: 'Seattle', date: DAY(1), customerName: 'Audit Co', customerId: need('customer')(), status: 'scheduled', slabs: 2 }), 'delivery');

  await step('transfer ticket', 'POST', '/api/deliveries', () => ({ id: 'AUDIT-T1', ticketType: 'transfer', deliveryType: 'transfer', location: 'Portland', transferDestination: 'Seattle', date: DAY(-1), expectedArrivalDate: DAY(2), numberOfSlabs: 4, status: 'scheduled', transferNumber: 'AUDIT-TR-1' }), 'transfer');

  // ── card receipts ───────────────────────────────────────────────────
  await step('receipt category', 'POST', '/api/card-receipts/categories', { label: 'Audit Fuel' }, 'category');
  await step('company card', 'POST', '/api/card-receipts/cards', { userId: adminId, issuer: 'amex', lastDigits: '12345', label: 'AUDI12345', amexName: 'AUDIT ADMIN', location: 'Seattle' }, 'card');
  await step('expense', 'POST', '/api/card-receipts/expenses', () => ({ id: '6b0000000000000000000b01', date: DAY(-1), merchant: 'Audit Gas', total: '40.00', category: ids.categoryName || 'Audit Fuel', cardId: ids.card, lostReason: 'Audit: the receipt was lost at the pump' }), 'expense');

  // ── suppliers, files ────────────────────────────────────────────────
  await step('supplier', 'POST', '/api/suppliers/suppliers', { name: 'Audit Quarry', email: 'quarry@audit.test', language: 'en', country: 'US' }, 'supplier');
  await step('purchase order', 'POST', '/api/suppliers/pos', () => ({ id: '6b0000000000000000000c01', supplierId: need('supplier')(), poNumber: 'PO-AUDIT-1', shipTo: 'Seattle', lines: [{ material: 'Calacatta', slabs: 10 }] }), 'po');
  await step('team folder', 'POST', '/api/team-files/folders', { name: 'Audit folder' }, 'folder');

  // ── a second person (so approving "someone else's" receipt is possible), a role, a supplier login ────────
  try {
    const doc = await app.staff.newUserDoc({ username: 'holder', displayName: 'Audit Holder', email: 'holder@audit.test', role: 'admin', assignedLocations: ['Seattle'], location: 'Seattle', password: 'not-used-here', sessionVersion: 0 });
    await doc.save();
    ids.holder = String(doc._id);
    report.push({ step: 'second staff person', status: 200, ok: true, note: '' });
  } catch (e) { report.push({ step: 'second staff person', status: 0, ok: false, note: String((e as Error).message).slice(0, 140) }); }
  await step('role', 'POST', '/api/admin/roles', { name: 'audit_role', displayName: 'Audit role', permissions: ['view_customers'] }, 'role');
  await step('supplier login', 'POST', () => `/api/suppliers/suppliers/${need('supplier')()}/logins`, { name: 'Quarry Contact', email: 'contact@audit.test', language: 'en' }, 'login');
  await step('holder card', 'POST', '/api/card-receipts/cards', () => ({ userId: need('holder')(), issuer: 'encore', lastDigits: '4444', label: 'HOLD4444', amexName: 'AUDIT HOLDER', location: 'Seattle' }), 'card2');
  await step('holder expense', 'POST', '/api/card-receipts/expenses', () => ({ id: '6b0000000000000000000b02', onBehalfOf: need('holder')(), date: DAY(-1), merchant: 'Audit Lunch', total: '60.00', category: ids.categoryName || 'Audit Fuel', cardId: ids.card2, lostReason: 'Audit: the receipt was lost at the pump' }), 'expense2');
  await step('carrier', 'POST', '/api/accounting/carriers', { name: 'Audit Freight' }, 'carrier');
  await step('freight charge', 'POST', '/api/accounting/freight-charges', () => ({ location: 'Seattle', deliveryDate: DAY(-1), carrierId: need('carrier')(), amount: '500.00', description: 'Audit haul' }), 'charge');
  await step('freight charge 2', 'POST', '/api/accounting/freight-charges', () => ({ location: 'Seattle', deliveryDate: DAY(-1), carrierId: need('carrier')(), amount: '250.00', description: 'Audit haul 2' }), 'charge2');
  await step('carrier invoice', 'POST', '/api/accounting/carrier-invoices', () => ({ carrierId: need('carrier')(), invoiceNumber: 'INV-AUDIT-1', invoiceDate: DAY(-1), total: '250.00', chargeIds: [need('charge2')()] }), 'invoice');

  ids.delivery = 'AUDIT-D1'; // deliveries are addressed by their ticket id, not the row's
  const values: Record<string, unknown> = {
    location: 'Seattle', branch: 'Seattle', transferDestination: 'Portland',
    company: 'Audit Co', companyName: 'Audit Co', customerName: 'Audit Co', customer: ids.customer, customerId: ids.customer,
    userId: adminId, repId: adminId, salesRep: adminId,
    supplierId: ids.supplier, poId: ids.po, categoryId: ids.category, cardId: ids.card,
    folderId: ids.folder, parentId: ids.folder
  };
  for (const k of Object.keys(values)) if (values[k] === undefined || values[k] === '') delete values[k];
  return { ids, values, report, adminId, versions: {} };
}

/** `:param` → the id this world holds for it, or '' (the audit then makes one up, as it always did). */
export function idFor(world: World, route: string, param: string): string {
  const i = world.ids;
  const named: Record<string, string> = { lid: i.login, shipmentId: i.shipment, customerId: i.customer, visitId: i.visit, resourceId: i.resource, contactId: i.contact, userId: world.adminId, location: 'Seattle', date: DAY(-1) };
  if (param === 'id' && /\/(receiving|receive)$/.test(route)) return 'AUDIT-T1';
  if (param === 'id' && /^\/api\/card-receipts\/expenses\/:id\/(approve|send-back|ask|ask\/withdraw|answer|reopen|details|use-receipt)$/.test(route)) return i.expense2 ?? '';
  if (param !== 'id' && named[param]) return named[param];
  if (param !== 'id') return '';
  const byPrefix: Array<[string, string]> = [
    ['/api/customers', 'customer'], ['/api/partners', 'customer'], ['/api/admin/customers', 'customer'],
    ['/api/schedule', 'schedule'], ['/api/lost-sales', 'lostSale'], ['/api/checkin', 'checkin'],
    ['/api/payments-received', 'payment'], ['/api/deliveries', 'delivery'],
    ['/api/card-receipts/categories', 'category'], ['/api/card-receipts/cards', 'card'], ['/api/card-receipts/expenses', 'expense'],
    ['/api/suppliers/suppliers', 'supplier'], ['/api/suppliers/pos', 'po'],
    ['/api/visit-types', 'visitType'], ['/api/resource-types', 'resourceType'], ['/api/resource-families', 'family'],
    ['/api/visit-cadence/customers', 'customer'], ['/api/admin/locations', 'location'], ['/api/admin/users', 'holder'], ['/api/admin/roles', 'role'],
    ['/api/accounting/carriers', 'carrier'], ['/api/accounting/freight-charges', 'charge'], ['/api/accounting/carrier-invoices', 'invoice'], ['/api/team-files', 'folder'], ['/api/sales-dashboard', 'folder']
  ];
  const hit = byPrefix.find(([p]) => route === p || route.startsWith(`${p}/`));
  return hit ? i[hit[1]] ?? '' : '';
}

/** The value a field of this name should hold in this world, when the world has one. */
export function fieldValue(world: World, name: string): unknown {
  return Object.prototype.hasOwnProperty.call(world.values, name) ? world.values[name] : undefined;
}

/** A whole request body for a route whose handler passes `req.body` on to a helper, which the scan can't see into. */
export function bodyOverride(world: World, method: string, route: string): Record<string, unknown> | null {
  const i = world.ids;
  const reading = () => ({ lat: 47.6062, lng: -122.3321, accuracyM: 20, takenAtMs: Date.now(), device: 'computer' });
  const key = `${method} ${route.replace(/\/api\/(partners|sales\/customers|admin\/customers)/, '/api/customers')}`;
  const stop = { customerId: i.customer, startTime: `${DAY(2)}T11:00:00.000`, endTime: `${DAY(2)}T11:30:00.000`, type: 'Visit', title: 'Audit stop' };
  const month = (n: number) => ({ month: n, amount: 1000 });
  const at = (id: string | undefined) => world.versions[id ?? ''] ?? 0;
  const acct = (id: string | undefined, extra: Record<string, unknown> = {}) => ({ version: at(id), ...extra });
  const pay = { paidOn: DAY(-1), method: 'check', reference: 'AUDIT-1' };
  const table: Record<string, Record<string, unknown>> = {
    'POST /api/customers': { company: 'Third Audit Co', name: 'Third Audit Co', contactName: 'Pat', email: 'third@audit.test', phone: '2065550103', location: 'Seattle', type: 'Fabricator' },
    'PUT /api/customers/:id': { company: 'Audit Co', name: 'Audit Co', contactName: 'Pat Audit', email: 'auditco@audit.test', phone: '2065550100', location: 'Seattle', type: 'Fabricator', notes: 'edited by the audit' },
    'PATCH /api/customers/bulk': { ids: [i.customer2].filter(Boolean), status: 'Onboarded' },
    'POST /api/customers/:customerId/associations': { partnerId: i.customer2, customerId: i.customer2, relation: 'partner' },
    'POST /api/customers/:customerId/visits': { purpose: 'Quick note', date: DAY(-1), notes: 'Audit visit 2', loggedFrom: reading() },
    'PUT /api/customers/:customerId/visits/:visitId': { purpose: 'Quick note', date: DAY(-1), notes: 'Audit visit, edited' },
    'PATCH /api/customers/:customerId/visits/:visitId/follow-up': { action: 'note', outcome: 'Audit' },
    'POST /api/customers/:customerId/resources': { title: 'Audit tower 2', resourceType: 'Moda Tower', type: 'Moda Tower', date: DAY(-1), loggedFrom: reading() },
    'PUT /api/customers/:customerId/resources/:resourceId': { title: 'Audit tower, edited', resourceType: 'Moda Tower', type: 'Moda Tower', date: DAY(-1) },
    'POST /api/schedule': { ...stop }, 'PUT /api/schedule/:id': { ...stop },
    'POST /api/schedule/bulk': { date: DAY(3), stops: [{ customerId: i.customer }] },
    'DELETE /api/schedule/route': { date: DAY(3) },
    'POST /api/payments-received': { id: '6b0000000000000000000a02', location: 'Seattle', date: DAY(-1), customerId: i.customer, customerName: 'Audit Co', method: 'check', amount: '75.00', reference: '1234' },
    'PUT /api/payments-received/:id': { location: 'Seattle', date: DAY(-1), customerId: i.customer, customerName: 'Audit Co', method: 'cash', amount: '130.00' },
    'POST /api/payments-received/:id/void': { reason: 'Audit void' },
    'POST /api/deliveries': { id: 'AUDIT-D2', ticketType: 'delivery', deliveryType: 'jobsite', location: 'Seattle', date: DAY(2), customerName: 'Audit Co', customerId: i.customer, status: 'scheduled', slabs: 1 },
    'PATCH /api/deliveries/:id/status': { status: 'delayed' },
    'PATCH /api/deliveries/:id/assignment': { deliveryType: 'jobsite', date: DAY(1), truckId: i.truck || '' },
    'PATCH /api/deliveries/:id/pod': { pod: { signedBy: 'Audit', signedAt: new Date().toISOString(), name: 'Audit' } },
    'PATCH /api/deliveries/:id/receiving': { expectedArrivalDate: DAY(4), numberOfSlabs: 5, status: 'scheduled' },
    'PATCH /api/deliveries/:id/receive': { receivedOn: DAY(0), received: true },
    'PUT /api/daily-reports/:date': { location: 'Seattle', status: 'draft', transfers: [], visitors: { homeowners: 3 } },
    'POST /api/daily-reports/:date/submit': { location: 'Seattle' },
    'POST /api/daily-reports/:date/reopen': { location: 'Seattle', reason: 'Audit reopens the day' },
    'PATCH /api/deliveries/order': { updates: [{ id: 'AUDIT-D1', routeNumber: 1 }] },
    'DELETE /api/deliveries/:id/pod': { reason: 'Audit clears the proof' },
    'POST /api/deliveries/arrivals': { id: 'AUDIT-ARR-1', from: 'Portland', to: 'Seattle', arrivedOn: DAY(-1), transferNumber: 'T-AUDIT', numberOfSlabs: '3', truckId: i.truck || '', notes: 'audit' },
    'PATCH /api/admin/locations/:id': locationRecordFromValues({ ...emptyLocationValues(), fullName: 'Easy Stones - Seattle', name: 'Seattle', shortCode: 'SEA', street: '2 Main St', city: 'Seattle', state: 'WA', zip: '98101' }) as Record<string, unknown>,
    'PUT /api/admin/locations/:id': locationRecordFromValues({ ...emptyLocationValues(), fullName: 'Easy Stones - Seattle', name: 'Seattle', shortCode: 'SEA', street: '2 Main St', city: 'Seattle', state: 'WA', zip: '98101' }) as Record<string, unknown>,
    'POST /api/admin/locations': locationRecordFromValues({ ...emptyLocationValues(), fullName: 'Easy Stones - Tacoma', name: 'Tacoma', shortCode: 'TAC', street: '3 Main St', city: 'Tacoma', state: 'WA', zip: '98402' }) as Record<string, unknown>,
    'PATCH /api/visit-types/reorder': { ids: [i.visitType, i.visitType2].filter(Boolean) },
    'PATCH /api/resource-types/reorder': { ids: [i.resourceType].filter(Boolean) },
    'PATCH /api/resource-families/reorder': { ids: [i.family].filter(Boolean) },
    'POST /api/card-receipts/categories': { label: 'Audit Parking' },
    'PUT /api/card-receipts/categories/:id': { label: 'Audit Fuel renamed' },
    'POST /api/card-receipts/cards': { userId: i.holder, issuer: 'amex', lastDigits: '55555', label: 'HOLD55555', location: 'Seattle' },
    'PUT /api/card-receipts/expenses/:id': { date: DAY(-1), merchant: 'Audit Gas edited', total: '41.00', category: i.categoryName || 'Audit Fuel', lostReason: 'Audit: the receipt was lost at the pump', expectedUpdatedAt: undefined as never },
    'POST /api/card-receipts/expenses/:id/merge': { date: DAY(-1), merchant: 'Audit Gas', total: '41.00', category: i.categoryName || 'Audit Fuel', lostReason: 'Audit: the receipt was lost at the pump' },
    'POST /api/card-receipts/expenses/:id/approve': { comment: 'Audit approves' },
    'POST /api/card-receipts/expenses/:id/send-back': { reason: 'Other', comment: 'Audit sends it back' },
    'POST /api/card-receipts/expenses/:id/ask': { targetId: i.holder, comment: 'Audit question?' },
    'PUT /api/card-receipts/expenses/:id/details': { category: i.categoryName || 'Audit Fuel', note: 'Audit note' },
    'POST /api/card-receipts/expenses/:id/reopen': { reason: 'Audit reopens it' },
    'DELETE /api/card-receipts/expenses/:id': { reason: 'Audit deletes this receipt' },
    'DELETE /api/card-receipts/categories/:id': { moveTo: i.categoryName || '' },
    'POST /api/card-receipts/expenses/remind/preview': { ids: [i.expense2].filter(Boolean) },
    'POST /api/card-receipts/expenses/remind': { ids: [i.expense2].filter(Boolean) },
    'PUT /api/card-receipts/auto-reminders': { on: false },
    'POST /api/suppliers/suppliers': { name: 'Second Quarry', email: 'q2@audit.test', language: 'en', country: 'US' },
    'PUT /api/suppliers/suppliers/:id': { name: 'Audit Quarry', email: 'quarry@audit.test', language: 'en', country: 'US', notes: 'edited' },
    'POST /api/suppliers/suppliers/:id/logins': { name: 'Second Contact', email: 'contact2@audit.test', language: 'en' },
    'PUT /api/suppliers/suppliers/:id/logins/:lid': { name: 'Quarry Contact', email: 'contact@audit.test', language: 'en' },
    'POST /api/suppliers/pos': { id: '6b0000000000000000000c02', supplierId: i.supplier, poNumber: 'PO-AUDIT-2', shipTo: 'Seattle', lines: [{ material: 'Statuario', slabs: 4 }] },
    'PUT /api/suppliers/pos/:id': { supplierId: i.supplier, poNumber: 'PO-AUDIT-1', shipTo: 'Seattle', lines: [{ material: 'Calacatta', slabs: 12 }] },
    'POST /api/suppliers/pos/:id/status': { status: 'open' },
    'POST /api/accounting/carriers': { name: 'Second Freight' },
    'PATCH /api/accounting/carriers/:id': acct(i.carrier, { notes: 'edited by the audit' }),
    'POST /api/accounting/carriers/:id/deactivate': acct(i.carrier), 'POST /api/accounting/carriers/:id/reactivate': acct(i.carrier),
    'POST /api/accounting/freight-charges': { location: 'Seattle', deliveryDate: DAY(-1), carrierId: i.carrier, amount: '75.00', description: 'Audit haul 3' },
    'PATCH /api/accounting/freight-charges/:id': acct(i.charge, { notes: 'edited by the audit' }),
    'POST /api/accounting/freight-charges/approve': { items: [{ id: i.charge, version: at(i.charge) }] },
    'POST /api/accounting/freight-charges/unapprove': { items: [{ id: i.charge, version: at(i.charge) }] },
    'POST /api/accounting/freight-charges/pay': { items: [{ id: i.charge, version: at(i.charge) }], ...pay },
    'POST /api/accounting/freight-charges/:id/void': acct(i.charge, { reason: 'Audit void' }),
    'POST /api/accounting/freight-charges/:id/resolve-flags': acct(i.charge),
    'POST /api/accounting/carrier-invoices': { carrierId: i.carrier, invoiceNumber: 'INV-AUDIT-2', invoiceDate: DAY(-1), total: '500.00', chargeIds: [i.charge].filter(Boolean) },
    'PATCH /api/accounting/carrier-invoices/:id': acct(i.invoice, { notes: 'edited by the audit' }),
    'POST /api/accounting/carrier-invoices/:id/approve': acct(i.invoice), 'POST /api/accounting/carrier-invoices/:id/unapprove': acct(i.invoice),
    'POST /api/accounting/carrier-invoices/:id/pay': acct(i.invoice, pay),
    'POST /api/accounting/carrier-invoices/:id/void': acct(i.invoice, { reason: 'Audit void' }),
    'PUT /api/sales-goals/:userId': { months: Array.from({ length: 12 }, () => 1000) },
    'PUT /api/visit-cadence/setup/:location': { rules: { 1: 2, 2: 4, 3: 6, 4: 8 }, reminderDays: [1], summaryDay: 5 },
    'PUT /api/visit-cadence/customers/:id/override': { mode: 'custom', weeks: 3, reason: 'Audit override reason' },
    'POST /api/visit-cadence/remind': { userIds: [i.holder].filter(Boolean), reps: [i.holder].filter(Boolean) },
    'PUT /api/nav-order': { order: {} },
    'PUT /api/admin/customers/:id': { password: 'Audit-Pass-1234!' },
    'PUT /api/user/me/pinned-tabs': { pinnedTabs: ['customers'] },
    'PUT /api/user/me/route-planner-filters': { activeLevels: { 1: true, 2: true, 3: true, 4: false } },
    'POST /api/location-tracking/locate': { userId: i.holder, reason: 'Audit asks where they are' },
    'POST /api/team-files/folders': { name: 'Audit folder 2', parentId: i.folder },
    'PATCH /api/team-files/:id': { name: 'Audit folder renamed' },
    'PUT /api/crossover-sheet/:colorId/:crossoverId': { name: 'Audit' },
    'POST /api/lost-sales': { customerName: 'Audit Co', customerId: i.customer, productName: 'Statuario', slabsCount: 1, sfPerSlab: 40, pricePerSf: 25, location: 'Seattle', reason: 'Out of Stock' },
    'PUT /api/lost-sales/:id': { customerName: 'Audit Co', productName: 'Statuario', slabsCount: 2, sfPerSlab: 40, pricePerSf: 25, location: 'Seattle', reason: 'Out of Stock' },
    'POST /api/admin/roles': { name: 'audit_role_two', displayName: 'Audit role two', permissions: ['view_customers'] },
    'PUT /api/admin/roles/:id': { displayName: 'Audit role renamed', permissions: ['view_customers', 'view_dashboard'] },
    'POST /api/admin/users': { username: 'audit_third', displayName: 'Audit Third', email: 'third-user@audit.test', role: 'audit_role', assignedLocations: ['Seattle'], location: 'Seattle', temporaryPassword: 'Temp-Audit-1234!', joiningDate: DAY(0) },
    'PUT /api/admin/users/:id': { displayName: 'Audit Holder', email: 'holder@audit.test', role: 'admin', assignedLocations: ['Seattle'], location: 'Seattle' },
    'PATCH /api/admin/users/:id/active': { active: false },
    'POST /api/resource-types': { label: 'Moda Tabletop', family: 'Display towers' }
  };
  const hit = table[`${method} ${route}`] ?? table[key];
  if (!hit) return null;
  return Object.fromEntries(Object.entries(hit).filter(([, v]) => v !== undefined));
}

/** Read each Accounting list to learn every record's current version (a stale one is refused with 409). */
export async function refreshVersions(app: AuditServer, world: World): Promise<void> {
  for (const path of ['/api/accounting/freight-charges', '/api/accounting/carriers', '/api/accounting/carrier-invoices']) {
    const r = await app.call('GET', `${path}?status=all`);
    const walk = (v: any): void => {
      if (Array.isArray(v)) { v.forEach(walk); return; }
      if (!v || typeof v !== 'object') return;
      const id = v._id ?? v.id;
      if (typeof id === 'string' && typeof v.version === 'number') world.versions[id] = v.version;
      Object.values(v).forEach(walk);
    };
    walk(j(r.text));
  }
}
