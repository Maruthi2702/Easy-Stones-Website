/**
 * One live ticket per number, through the real router on MongoDB and on Postgres (same
 * request, same answer), plus what only Postgres can do: its unique index refusing two
 * saves that raced past the check. Rule: src/utils/deliveryNumber.ts.
 */
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { openWriteParity, type WriteParity } from '../db/customers/writes/writeParity.ts';
import Delivery from '../models/Delivery.ts';
import { deliveries as deliveriesTable } from '../db/schema/operations.ts';
import { saveDelivery, createDelivery, updateDelivery, NumberTakenError } from '../db/deliveries/index.ts';
import * as check from '../services/deliveryNumberCheck.ts';
import type { Loose } from '../types/records.ts';

vi.mock('../services/transferArrivalEmail.ts', () => ({ notifyArrivalLogged: async () => {} }));
vi.mock('../services/deliveryNumberCheck.ts', async (original) => {
  const m = await original<typeof import('../services/deliveryNumberCheck.ts')>();
  return { ...m, numberRefusal: vi.fn(m.numberRefusal) };
});

const oid = () => new mongoose.Types.ObjectId();
const has = (req: Loose, p: string) => (req.user.permissions || []).includes(p);
const as = (user: Loose) => ({ 'x-test-user': JSON.stringify(user) });
const ALL = ['view_delivery_schedule', 'edit_delivery_schedule', 'delete_delivery_schedule'];
const SEATTLE = { username: 'dee', role: 'manager', permissions: ALL, assignedLocations: ['Seattle'] };
const SPOKANE = { username: 'sam', role: 'manager', permissions: ALL, assignedLocations: ['Spokane'] };
const VIEWER = { username: 'vic', role: 'viewer', permissions: ['view_delivery_schedule'], assignedLocations: ['Seattle'] };
const DRIVER = { username: 'angel', role: 'driver', permissions: ['view_delivery_schedule', 'delivery_driver_view'], assignedLocations: ['Seattle'] };

let t: WriteParity;
let app: express.Express;

const ticket = (id: string, over: Loose = {}) => ({
  _id: oid(), id, truckId: 'drv_angel', routeNumber: 1, date: '2026-11-10', time: '09:00 AM', location: 'Seattle',
  deliveryType: 'jobsite', status: 'scheduled', customerName: `Customer ${id}`, address: '1 Main St', numberOfSlabs: 2,
  soNumber: '', createdAt: new Date('2026-11-01T10:00:00Z'), updatedAt: new Date('2026-11-09T10:00:00Z'), ...over
});
/** A body for POST /deliveries (no _id: the route makes the record). */
const body = (id: string, over: Loose = {}) => { const { _id, createdAt, updatedAt, ...rest } = ticket(id, over); return rest; };

beforeAll(async () => {
  t = await openWriteParity(async db => {
    await db.collection('locations').insertMany(['Seattle', 'Spokane', 'Kent'].map(name => ({ _id: oid(), name })));
    await Delivery.insertMany([
      ticket('so1', { soNumber: '48213', createdByName: 'Pat' }),
      ticket('so1p1', { soNumber: '48213-1', date: '2026-11-11', routeNumber: 2 }),
      ticket('canc', { soNumber: '55555', status: 'cancelled' }),
      ticket('canc2', { soNumber: '66666', status: 'cancelled', routeNumber: 2 }),
      ticket('old77', { soNumber: '77777', status: 'cancelled', date: '2026-11-12' }),
      ticket('new77', { soNumber: '77777', date: '2026-11-13' }),
      ticket('kent1', { soNumber: 'K-1', location: 'Kent', truckId: 'drv_k', createdByName: 'Kim' }),
      ticket('trA', { deliveryType: 'transfer', location: 'Spokane', transferDestination: 'Seattle', soNumber: 'TRF-100', truckId: 'drv_k', date: '2026-11-10', expectedArrivalDate: '2026-11-11', customerName: 'Transfer: Spokane → Seattle' }),
      ticket('done', { soNumber: '88888', status: 'completed', date: '2026-11-09', pod: { signeeName: 'Pat', verified: true } }),
      ticket('e1', { soNumber: '', routeNumber: 3 }), ticket('e2', { soNumber: '', routeNumber: 4 }),
      ticket('p1', { soNumber: 'TBD', routeNumber: 5 }), ticket('p2', { soNumber: 'tbd', routeNumber: 6 }),
      ticket('inv1', { soNumber: '', invoiceNumber: 'INV-9', routeNumber: 7 })
    ]);
  }, 'DB_DELIVERIES');

  app = express();
  app.use(express.json());
  app.set('io', { emit: () => {}, to: () => ({ emit: () => {} }), sockets: { adapter: { rooms: { keys: () => [][Symbol.iterator]() } } } });
  const { default: createDeliveriesRouter } = await import('./deliveries.ts');
  app.use('/api', createDeliveriesRouter({
    authenticate: (req: Loose, _res: Loose, next: () => void) => { req.user = JSON.parse(req.headers['x-test-user'] || '{}'); next(); },
    requirePermission: (...ps: string[]) => (req: Loose, res: Loose, next: () => void) => (ps.every(p => has(req, p)) ? next() : res.status(403).json({})),
    requireAnyPermission: (...ps: string[]) => (req: Loose, res: Loose, next: () => void) => (ps.some(p => has(req, p)) ? next() : res.status(403).json({})),
    getPerformerInfo: async () => ({ id: 'u1', name: 'Dee' }),
    processBase64Images: async (x: unknown[]) => x,
    getNowLocalISO: () => '2026-11-10T09:30:00.000'
  }));
}, 240000);

afterAll(async () => { await t?.close(); });

/** The same request on both databases: same status, same code. Answers the Postgres side. */
async function same(user: Loose, send: (agent: ReturnType<typeof request>) => request.Test) {
  const ask = async () => { const r = await send(request(app)).set(as(user)); return { status: r.status, body: r.body as Loose }; };
  const { mongo, postgres } = await t.both(ask);
  expect(postgres.status, JSON.stringify(postgres.body)).toBe(mongo.status);
  expect(postgres.body.code).toBe(mongo.body.code);
  return postgres;
}

describe('a new ticket', () => {
  it('is refused when a live ticket holds the number, whatever its status, day or branch’s spacing and case', async () => {
    for (const number of ['48213', ' 48213 ', '48213\u00a0']) {
      const r = await same(SEATTLE, a => a.post('/api/deliveries').send(body('dup', { soNumber: number })));
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ code: 'number_taken', existingId: 'so1', location: 'Seattle', status: 'scheduled', canOpen: true, canMove: true, moveVia: 'assignment', createdBy: 'Pat', date: '2026-11-10' });
      expect(r.body.error).toMatch(/^Already on the schedule: Seattle, Nov 10, scheduled\./);
    }
    // a completed one counts too
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('dup', { soNumber: '88888' })))).status).toBe(409);
    const done = await same(SEATTLE, a => a.post('/api/deliveries').send(body('dup', { soNumber: '88888' })));
    expect(done.body.canMove).toBe(false); // already delivered: it is not moved to another day
  });

  it('treats /1 and -1 as the same part and lets a different part through', async () => {
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('d1', { soNumber: '48213/1' })))).status).toBe(409);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('d2', { soNumber: '48213 -1' })))).status).toBe(409);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('p2x', { soNumber: '48213/2', routeNumber: 8 })))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('p3x', { soNumber: '48213-3', routeNumber: 9 })))).status).toBe(200);
  });

  it('is not held up by a cancelled ticket, no number, or a placeholder', async () => {
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('n1', { soNumber: '55555', routeNumber: 10 })))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('n2', { soNumber: '', routeNumber: 11 })))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('n3', { soNumber: 'TBD', routeNumber: 12 })))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('n4', { soNumber: 'n/a', routeNumber: 13 })))).status).toBe(200);
  });

  it('shares its number space with will calls, but not with transfers', async () => {
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('w1', { soNumber: '48213', deliveryType: 'will_call', truckId: '' })))).status).toBe(409);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('x1', { soNumber: '48213', deliveryType: 'transfer', transferDestination: 'Spokane', routeNumber: 14 })))).status).toBe(200);
  });

  it('lets a return reuse its order number, once (owner, 2026-12-21)', async () => {
    const first = await same(SEATTLE, a => a.post('/api/deliveries').send(body('r1', { soNumber: '48213', deliveryType: 'return' })));
    expect(first.status).toBe(200);
    const second = await same(SEATTLE, a => a.post('/api/deliveries').send(body('r2', { soNumber: '48213', deliveryType: 'return' })));
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('number_taken');
    // a second return of the same order says /2, like a half delivery
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('r3', { soNumber: '48213/2', deliveryType: 'return' })))).status).toBe(200);
    // and the order itself still can't be entered twice
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('o2', { soNumber: '48213' })))).status).toBe(409);
  });

  it('uses the invoice number when there is no SO, and records who made it', async () => {
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('i1', { soNumber: '', invoiceNumber: 'inv-9' })))).status).toBe(409);
    const made = await same(SEATTLE, a => a.post('/api/deliveries').send(body('mine', { soNumber: 'MINE-1', routeNumber: 15 })));
    expect(made.body.createdByName).toBe('Dee');
    const again = await same(SEATTLE, a => a.post('/api/deliveries').send(body('mine2', { soNumber: 'MINE-1' })));
    expect(again.body.createdBy).toBe('Dee');
    // a client can't name the creator
    const lie = await same(SEATTLE, a => a.post('/api/deliveries').send(body('lie', { soNumber: 'LIE-1', routeNumber: 16, createdByName: 'Someone Else' })));
    expect(lie.body.createdByName).toBe('Dee');
  });

  it('another branch’s ticket answers with its branch and status only', async () => {
    const r = await same(SEATTLE, a => a.post('/api/deliveries').send(body('k', { soNumber: 'k-1' })));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'number_taken', location: 'Kent', status: 'scheduled', canOpen: false, canMove: false });
    expect(r.body).not.toHaveProperty('existingId');
    expect(r.body).not.toHaveProperty('date');
    expect(r.body).not.toHaveProperty('createdBy');
    expect(r.body.error).toBe('SO / invoice # K-1 is already on the schedule at Kent (scheduled).');
  });
});

describe('an edit', () => {
  it('never trips over its own number, and an unchanged number is not re-checked', async () => {
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'so1', soNumber: '48213', notes: 'gate code' }))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'so1', soNumber: ' 48213 ', time: '10:30 AM' }))).status).toBe(200);
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'so1', time: '11:00 AM' }))).status).toBe(200);
  });

  it('is refused when it changes to a number someone else holds', async () => {
    const r = await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'so1', soNumber: '48213-1' }));
    expect(r.status).toBe(409);
    expect(r.body.existingId).toBe('so1p1');
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'so1', soNumber: '48213', deliveryType: 'jobsite' }))).status).toBe(200);
  });

  it('a driver’s ePOD is not questioned', async () => {
    expect((await same(DRIVER, a => a.post('/api/deliveries').send({ id: 'so1', pod: { signeeName: 'Pat', notes: 'ok' } }))).status).toBe(200);
  });
});

describe('bringing a cancelled ticket back', () => {
  it('is refused while another live ticket has the number, by status, by the board’s drag, and by an edit', async () => {
    const byStatus = await same(SEATTLE, a => a.patch('/api/deliveries/old77/status').send({ status: 'scheduled' }));
    expect(byStatus.status).toBe(409);
    expect(byStatus.body.existingId).toBe('new77');
    const byDrag = await same(SEATTLE, a => a.patch('/api/deliveries/old77/assignment').send({ deliveryType: 'jobsite', truckId: 'drv_angel', date: '2026-11-12' }));
    expect(byDrag.status).toBe(409);
    const byEdit = await same(SEATTLE, a => a.post('/api/deliveries').send({ id: 'old77', status: 'pending' }));
    expect(byEdit.status).toBe(409);
  });

  it('works when nothing else holds the number, and leaving a status alone is never questioned', async () => {
    expect((await same(SEATTLE, a => a.patch('/api/deliveries/canc2/status').send({ status: 'scheduled' }))).status).toBe(200);
    expect((await same(SEATTLE, a => a.patch('/api/deliveries/so1/status').send({ status: 'delayed' }))).status).toBe(200);
    expect((await same(SEATTLE, a => a.patch('/api/deliveries/so1/status').send({ status: 'cancelled' }))).status).toBe(200);
    // so1 is cancelled now, so a new ticket can take 48213, and then so1 can't come back
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(body('take', { soNumber: '48213', routeNumber: 17 })))).status).toBe(200);
    expect((await same(SEATTLE, a => a.patch('/api/deliveries/so1/status').send({ status: 'scheduled' }))).status).toBe(409);
  });
});

describe('transfers', () => {
  it('one live transfer per number company-wide, from either end', async () => {
    const mk = (id: string, over: Loose = {}) => body(id, { deliveryType: 'transfer', location: 'Seattle', transferDestination: 'Spokane', soNumber: 'TRF-100', date: '2026-11-12', ...over });
    const fromSeattle = await same(SEATTLE, a => a.post('/api/deliveries').send(mk('t1')));
    expect(fromSeattle.status).toBe(409);
    expect(fromSeattle.body).toMatchObject({ existingId: 'trA', location: 'Spokane', transferDestination: 'Seattle', canOpen: true, moveVia: 'receiving' });
    // a different branch pair is still the same transfer number
    const otherPair = await same(SEATTLE, a => a.post('/api/deliveries').send(mk('t2', { transferDestination: 'Kent' })));
    expect(otherPair.status).toBe(409);
  });

  it('a new transfer must carry its number', async () => {
    const mk = (id: string, soNumber: string) => body(id, { deliveryType: 'transfer', location: 'Seattle', transferDestination: 'Spokane', soNumber, routeNumber: 20 });
    for (const n of ['', '  ', 'TBD']) {
      const r = await same(SEATTLE, a => a.post('/api/deliveries').send(mk('t3', n)));
      expect(r.status).toBe(400);
      expect(r.body.error).toMatch(/Transfer #/);
    }
    expect((await same(SEATTLE, a => a.post('/api/deliveries').send(mk('t4', 'TRF-200')))).status).toBe(200);
  });

  it('Log arrival needs the number and finds the sender’s ticket, whichever From was typed', async () => {
    const arrival = { id: 'arrival-1001', from: 'Spokane', to: 'Seattle', arrivedOn: '2026-11-10', transferNumber: 'TRF-100', numberOfSlabs: '4', truckId: 'drv_angel' };
    const twin = await same(SEATTLE, a => a.post('/api/deliveries/arrivals').send(arrival));
    expect(twin.status).toBe(409);
    expect(twin.body).toMatchObject({ code: 'number_taken', existingId: 'trA', moveVia: 'receiving', canMove: true });
    const wrongFrom = await same(SEATTLE, a => a.post('/api/deliveries/arrivals').send({ ...arrival, id: 'arrival-1002', from: 'Kent' }));
    expect(wrongFrom.status).toBe(409);
    expect(wrongFrom.body.existingId).toBe('trA');
    const none = await same(SEATTLE, a => a.post('/api/deliveries/arrivals').send({ ...arrival, id: 'arrival-1003', transferNumber: '' }));
    expect(none.status).toBe(400);
    const fresh = await same(SEATTLE, a => a.post('/api/deliveries/arrivals').send({ ...arrival, id: 'arrival-1004', transferNumber: 'TRF-300' }));
    expect(fresh.status).toBe(201);
    expect(fresh.body.createdByName).toBe('Dee');
    // the sender logging it afterwards is told it is already there, and can open it
    const later = await same(SPOKANE, a => a.post('/api/deliveries').send(body('s1', { deliveryType: 'transfer', location: 'Spokane', transferDestination: 'Seattle', soNumber: 'TRF-300', routeNumber: 21 })));
    expect(later.status).toBe(409);
    // already received, so it can be opened but not moved to another day
    expect(later.body).toMatchObject({ existingId: 'arrival-1004', createdBy: 'Dee', canOpen: true, canMove: false, moveVia: '' });
  });

  it('a received transfer is not offered for moving', async () => {
    const r = await same(SEATTLE, a => a.get('/api/deliveries/number-check').query({ number: 'TRF-300', deliveryType: 'transfer' }));
    expect(r.body.twin.canMove).toBe(false);
  });
});

describe('GET /api/deliveries/number-check', () => {
  const ask = (user: Loose, q: Loose) => same(user, a => a.get('/api/deliveries/number-check').query(q));

  it('answers the ticket that has the number, and the parts of the same order', async () => {
    const r = await ask(SEATTLE, { number: '48213/1', deliveryType: 'jobsite' });
    expect(r.status).toBe(200);
    expect(r.body.twin).toMatchObject({ existingId: 'so1p1', code: 'number_taken' });
    const whole = await ask(SEATTLE, { number: '48213', deliveryType: 'jobsite' });
    expect(whole.body.related.map((x: Loose) => x.number)).toContain('48213-1');
  });

  it('says nothing for no number, a placeholder, a free number, or the ticket’s own', async () => {
    for (const number of ['', 'TBD', 'FREE-1']) {
      const r = await ask(SEATTLE, { number, deliveryType: 'jobsite' });
      expect(r.body.twin).toBeNull();
    }
    const own = await ask(SEATTLE, { number: '48213-1', deliveryType: 'jobsite', excludeId: 'so1p1' });
    expect(own.body.twin).toBeNull();
  });

  it('keeps another branch’s ticket to its branch and status, and is for people who can edit', async () => {
    const r = await ask(SEATTLE, { number: 'K-1', deliveryType: 'jobsite' });
    expect(r.body.twin).toMatchObject({ location: 'Kent', canOpen: false });
    expect(r.body.twin).not.toHaveProperty('existingId');
    expect((await ask(VIEWER, { number: 'K-1', deliveryType: 'jobsite' })).status).toBe(403);
  });
});

describe('the database index (Postgres only)', () => {
  const rowsHolding = async (ticketNumber: string) => t.pg.db.select({ id: deliveriesTable.ticketId }).from(deliveriesTable)
    .where(and(eq(deliveriesTable.soNumber, ticketNumber), sql`${deliveriesTable.status} <> 'cancelled'`));

  it('refuses a second live ticket with the same number even when the check was skipped', async () => {
    await t.on('postgres', async () => {
      await saveDelivery('race-a', body('race-a', { soNumber: 'RACE-1', routeNumber: 30 }));
      await expect(saveDelivery('race-b', body('race-b', { soNumber: ' race-1', routeNumber: 31 }))).rejects.toBeInstanceOf(NumberTakenError);
      // "RACE/1" is the same number as "RACE-1" (a trailing /N is read as -N)
      await expect(createDelivery(body('race-c', { soNumber: 'RACE/1', routeNumber: 32 }))).rejects.toBeInstanceOf(NumberTakenError);
    });
    expect(await rowsHolding('RACE-1')).toHaveLength(1);
  });

  it('answers the route’s own 409 when two saves race past the check', async () => {
    const asked = await t.on('postgres', async () => {
      await saveDelivery('race-x', body('race-x', { soNumber: 'RACE-2', routeNumber: 33 }));
      vi.mocked(check.numberRefusal).mockResolvedValueOnce(null); // the check saw nothing, as the second of two at once would
      const r = await request(app).post('/api/deliveries').set(as(SEATTLE)).send(body('race-y', { soNumber: 'race-2', routeNumber: 34 }));
      return { status: r.status, body: r.body as Loose };
    });
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ code: 'number_taken', existingId: 'race-x' });
    expect(await rowsHolding('race-2')).toHaveLength(0);
    expect(await rowsHolding('RACE-2')).toHaveLength(1);
  });

  it('lets a cancelled ticket and two empty or placeholder numbers sit beside live ones', async () => {
    await t.on('postgres', async () => {
      await saveDelivery('free-a', body('free-a', { soNumber: 'FREE-9', status: 'cancelled', routeNumber: 40 }));
      await saveDelivery('free-b', body('free-b', { soNumber: 'FREE-9', routeNumber: 41 }));
      await saveDelivery('free-c', body('free-c', { soNumber: '', routeNumber: 42 }));
      await saveDelivery('free-d', body('free-d', { soNumber: '', routeNumber: 43 }));
      await saveDelivery('free-e', body('free-e', { soNumber: 'None', routeNumber: 44 }));
      await saveDelivery('free-f', body('free-f', { soNumber: 'none', routeNumber: 45 }));
    });
    // un-cancelling the first is what the index refuses
    await expect(t.on('postgres', () => updateDelivery({ id: 'free-a' }, { status: 'scheduled' }))).rejects.toBeInstanceOf(NumberTakenError);
  });

  it('keeps a transfer number and an order number apart', async () => {
    await t.on('postgres', async () => {
      await saveDelivery('sp-a', body('sp-a', { soNumber: 'SPACE-1', routeNumber: 50 }));
      await saveDelivery('sp-b', body('sp-b', { soNumber: 'SPACE-1', deliveryType: 'transfer', transferDestination: 'Spokane', routeNumber: 51 }));
    });
    expect(await rowsHolding('SPACE-1')).toHaveLength(2);
  });
});
