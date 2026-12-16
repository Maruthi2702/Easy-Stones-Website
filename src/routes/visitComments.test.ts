// Comments on a visit (src/routes/visitComments.ts) on an in-memory Postgres: who reads, who writes, who edits and deletes,
// the stamp, a repeated add, the lists' counts, and an older app's Manager / HQ boxes turning into comments.
import type { Loose } from '../types/records.ts';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

const world = vi.hoisted(() => ({ visible: new Set<string>() as '*' | Set<string> }));
vi.mock('../services/teamDirectory.ts', () => ({ visiblePeopleOfRequest: async () => world.visible }));
vi.mock('../db/staff/index.ts', () => ({ roleDocFor: async ({ name }: { name: string }) => ({ name, displayName: name === 'manager' ? 'Manager' : 'Sales Representative' }) }));
import express from 'express';
import request from 'supertest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../db/schema/index.ts';
import { migrateDb } from '../db/client.ts';
import { useAppDbForTests } from '../db/appDb.ts';
import type { Db } from '../db/copy/plan.ts';
import { createCustomer } from '../db/customers/writes/core.postgres.ts';
import { commentsOf } from '../db/visitComments/index.ts';
import createVisitCommentsRouter, { createVisitCommentCountsRouter, saveOldBoxComments } from './visitComments.ts';

const REP = '0000000000000000000000a1', MARIA = '0000000000000000000000a2', BOSS = '0000000000000000000000a3';
const CUSTOMER = '0000000000000000000000c1';
const V_REP = '0000000000000000000000b1', V_MARIA = '0000000000000000000000b2';
const COMMENT = ['comment_on_visits'];
const as = (id: string, permissions: string[], role = 'sales_rep', name = 'Test User') =>
  ({ 'x-test-user': JSON.stringify({ id, permissions, role, displayName: name, location: 'Seattle' }) });
const base = (visit: string) => `/api/customers/${CUSTOMER}/visits/${visit}/comments`;

let client: PGlite, db: Db, app: express.Express;

beforeAll(async () => {
  process.env.DB_CUSTOMERS = 'postgres';
  client = new PGlite();
  db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  await migrateDb(db, 'pglite:memory');
  useAppDbForTests(db);
  await db.insert(schema.locations).values({ id: '000000000000000000000001', name: 'Seattle' });
  await db.insert(schema.roles).values([
    { id: 'ab'.repeat(12), name: 'sales_rep', displayName: 'Sales Representative' }, { id: 'cd'.repeat(12), name: 'manager', displayName: 'Manager' }
  ] as never);
  await db.insert(schema.users).values([
    { id: REP, username: 'rep', passwordHash: 'x', role: 'sales_rep' }, { id: MARIA, username: 'maria', passwordHash: 'x', role: 'manager' }, { id: BOSS, username: 'boss', passwordHash: 'x', role: 'manager' }
  ] as never);
  await createCustomer(db, { id: CUSTOMER, fields: { company: 'Arlington Floors', contactName: 'T', email: 'a@x.test', location: 'Seattle' }, rep: { salesRep: REP, salesRepName: '' }, geo: {}, createdBy: null } as never);
  await db.insert(schema.visits).values([
    { id: V_REP, customerId: CUSTOMER, position: 1, visitDate: '2026-12-15', createdAt: '2026-12-15 09:00:00', createdById: REP },
    { id: V_MARIA, customerId: CUSTOMER, position: 2, visitDate: '2026-12-15', createdAt: '2026-12-15 09:00:00', createdById: MARIA }
  ] as never);

  app = express(); app.use(express.json());
  const deps = {
    authenticate: (req: Loose, _res: Loose, next: () => void) => {
      const u = JSON.parse(req.headers['x-test-user']);
      req.user = u; req.userId = u.id; req.authUserDoc = { displayName: u.displayName, location: u.location, role: u.role }; next();
    },
    requireSalesPage: (_req: Loose, _res: Loose, next: () => void) => next()
  };
  app.use('/api/customers', createVisitCommentsRouter(deps));
  app.use('/api/customers/visit-comments', createVisitCommentCountsRouter(deps));
}, 90_000);
afterAll(async () => { delete process.env.DB_CUSTOMERS; await client?.close(); });
beforeEach(async () => {
  world.visible = new Set([REP, MARIA, BOSS]);
  await client.exec('DELETE FROM visit_comments');
});

describe('reading a visit\'s comments', () => {
  it('sends the thread oldest first with what this viewer may do', async () => {
    await request(app).post(base(V_REP)).set(as(MARIA, COMMENT, 'manager', 'Maria Lopez')).send({ text: 'first' }).expect(201);
    await request(app).post(base(V_REP)).set(as(REP, COMMENT, 'sales_rep', 'Rita Rep')).send({ text: 'second' }).expect(201);
    const res = await request(app).get(base(V_REP)).set(as(REP, COMMENT, 'sales_rep', 'Rita Rep')).expect(200);
    expect(res.body.canComment).toBe(true);
    expect(res.body.as).toEqual({ name: 'Rita Rep', role: 'Seattle · Sales Representative' });
    expect(res.body.comments.map((c: Loose) => [c.text, c.canEdit, c.canDelete])).toEqual([['first', false, false], ['second', true, true]]);
  });

  it('lets someone without the Comment switch read but not write', async () => {
    const res = await request(app).get(base(V_REP)).set(as(REP, [])).expect(200);
    expect(res.body.canComment).toBe(false);
    expect(res.body.as).toBeNull();
    await request(app).post(base(V_REP)).set(as(REP, [])).send({ text: 'hello' }).expect(403);
    expect(await commentsOf(V_REP, db)).toEqual([]);
  });

  it('answers 404 for a visit outside their view, and for one that does not exist, on every route', async () => {
    world.visible = new Set([REP]);
    await request(app).get(base(V_MARIA)).set(as(REP, COMMENT)).expect(404);
    await request(app).post(base(V_MARIA)).set(as(REP, COMMENT)).send({ text: 'hi' }).expect(404);
    await request(app).get(base('0000000000000000000000ff')).set(as(REP, COMMENT)).expect(404);
    await request(app).get(base('not-an-id')).set(as(REP, COMMENT)).expect(404);
    world.visible = '*';
    await request(app).get(base(V_MARIA)).set(as(BOSS, COMMENT)).expect(200);
  });
});

describe('posting', () => {
  it('stamps the name and "Branch · Role" as they are now', async () => {
    const res = await request(app).post(base(V_REP)).set(as(MARIA, COMMENT, 'manager', 'Maria Lopez')).send({ text: '  Good visit.  ' }).expect(201);
    expect(res.body.comment).toMatchObject({ authorName: 'Maria Lopez', authorRole: 'Seattle · Manager', text: 'Good visit.', authorId: MARIA, legacy: '', editedAt: null, canEdit: true, canDelete: true });
  });

  it('refuses empty and too-long text and a bad id', async () => {
    const send = (body: Loose) => request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send(body);
    await send({ text: '   ' }).expect(400);
    await send({}).expect(400);
    await send({ text: 'x'.repeat(2001) }).expect(400);
    await send({ text: 'ok', _id: 'nope' }).expect(400);
    expect(await commentsOf(V_REP, db)).toEqual([]);
  });

  it('answers a repeat of the same request with the saved comment, never a second', async () => {
    const send = () => request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send({ _id: 'aa'.repeat(12), text: 'once' });
    expect((await send()).status).toBe(201);
    const again = await send();
    expect(again.status).toBe(200);
    expect(again.body.alreadySaved).toBe(true);
    expect(await commentsOf(V_REP, db)).toHaveLength(1);
    // The same id with other words is not a repeat.
    await request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send({ _id: 'aa'.repeat(12), text: 'other' }).expect(409);
  });
});

describe('editing and deleting', () => {
  const make = async (id: string, name = 'Maria Lopez', role = 'manager', text = 'mine') =>
    (await request(app).post(base(V_REP)).set(as(id, COMMENT, role, name)).send({ text })).body.comment.id as string;

  it('only the author edits, and it says edited', async () => {
    const id = await make(MARIA);
    await request(app).patch(`${base(V_REP)}/${id}`).set(as(BOSS, ['delete_all_visits', 'edit_all_visits'])).send({ text: 'rewritten' }).expect(403);
    const res = await request(app).patch(`${base(V_REP)}/${id}`).set(as(MARIA, COMMENT)).send({ text: 'fixed' }).expect(200);
    expect(res.body.comment).toMatchObject({ text: 'fixed' });
    expect(res.body.comment.editedAt).toBeTruthy();
    await request(app).patch(`${base(V_REP)}/${id}`).set(as(MARIA, COMMENT)).send({ text: ' ' }).expect(400);
  });

  it('saving the same words again changes nothing and does not say edited', async () => {
    const id = await make(MARIA);
    const res = await request(app).patch(`${base(V_REP)}/${id}`).set(as(MARIA, COMMENT)).send({ text: 'mine' }).expect(200);
    expect(res.body.comment.editedAt).toBeNull();
  });

  it('the author deletes their own; Delete all deletes anyone\'s; a stranger cannot; it is hidden but kept', async () => {
    const a = await make(MARIA), b = await make(MARIA, 'Maria Lopez', 'manager', 'second');
    await request(app).delete(`${base(V_REP)}/${a}`).set(as(REP, COMMENT)).expect(403);
    await request(app).delete(`${base(V_REP)}/${a}`).set(as(MARIA, COMMENT)).expect(200);
    await request(app).delete(`${base(V_REP)}/${b}`).set(as(BOSS, ['delete_all_visits'], 'manager', 'The Boss')).expect(200);
    await request(app).delete(`${base(V_REP)}/${a}`).set(as(MARIA, COMMENT)).expect(404);
    expect((await request(app).get(base(V_REP)).set(as(REP, [])).expect(200)).body.comments).toEqual([]);
    const kept = (await client.query<{ removed_by_name: string }>(`select removed_by_name from visit_comments where id = '${b}'`)).rows[0];
    expect(kept.removed_by_name).toBe('The Boss');
  });

  it('a comment on another visit is not found under this one', async () => {
    const id = await make(MARIA);
    await request(app).patch(`${base(V_MARIA)}/${id}`).set(as(MARIA, COMMENT)).send({ text: 'x' }).expect(404);
    await request(app).delete(`${base(V_MARIA)}/${id}`).set(as(MARIA, COMMENT)).expect(404);
  });
});

describe('the lists\' counts', () => {
  it('counts only visits the caller can see and leaves out visits with none', async () => {
    await request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send({ text: 'a' }).expect(201);
    await request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send({ text: 'b' }).expect(201);
    world.visible = '*';
    await request(app).post(base(V_MARIA)).set(as(BOSS, COMMENT)).send({ text: 'c' }).expect(201);
    const ask = (ids: unknown[]) => request(app).post('/api/customers/visit-comments/counts').set(as(BOSS, [])).send({ visitIds: ids });
    expect((await ask([V_REP, V_MARIA, 'bad'])).body.counts).toEqual({ [V_REP]: 2, [V_MARIA]: 1 });
    world.visible = new Set([REP]);
    expect((await ask([V_REP, V_MARIA])).body.counts).toEqual({ [V_REP]: 2 });
    await ask(Array.from({ length: 501 }, () => 'x')).expect(400);
  });

  it('a removed comment is not counted', async () => {
    const id = (await request(app).post(base(V_REP)).set(as(MARIA, COMMENT)).send({ text: 'gone' })).body.comment.id;
    await request(app).delete(`${base(V_REP)}/${id}`).set(as(MARIA, COMMENT)).expect(200);
    expect((await request(app).post('/api/customers/visit-comments/counts').set(as(BOSS, [])).send({ visitIds: [V_REP] })).body.counts).toEqual({});
  });
});

describe('an older app\'s Manager / HQ boxes', () => {
  const asReq = (id: string, name: string): Loose => ({ userId: id, user: { displayName: name, role: 'manager' }, authUserDoc: { location: 'Seattle' } });

  it('turns a CHANGED box into a comment by the sender and ignores one sent back unchanged or empty', async () => {
    const n = await saveOldBoxComments(asReq(MARIA, 'Maria Lopez') as never, V_REP,
      { managerComment: 'Call the owner', headquartersComment: 'same as before' }, { managerComment: 'old text', headquartersComment: 'same as before' });
    expect(n).toBe(1);
    const [c] = await commentsOf(V_REP, db);
    expect(c).toMatchObject({ authorName: 'Maria Lopez', authorRole: 'Seattle · Manager', text: 'Call the owner', legacy: '' });
    expect(await saveOldBoxComments(asReq(MARIA, 'Maria Lopez') as never, V_REP, { managerComment: '  ', headquartersComment: undefined }, { managerComment: 'old' })).toBe(0);
    expect(await commentsOf(V_REP, db)).toHaveLength(1);
  });

  it('never throws, so a saved visit is not undone by it', async () => {
    expect(await saveOldBoxComments(asReq(MARIA, 'M') as never, 'not-an-id', { managerComment: 'x' })).toBe(0);
  });
});

describe('without the new database', () => {
  it('answers 503 on MongoDB and an empty count', async () => {
    process.env.DB_CUSTOMERS = 'mongo';
    try {
      await request(app).get(base(V_REP)).set(as(MARIA, COMMENT)).expect(503);
      expect((await request(app).post('/api/customers/visit-comments/counts').set(as(MARIA, [])).send({ visitIds: [V_REP] })).body.counts).toEqual({});
    } finally { process.env.DB_CUSTOMERS = 'postgres'; }
  });
});
