import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import createEmailLogRouter from './emailLog.ts';
import type { EmailQuery } from '../db/emailLog/index.ts';

const ROWS = [
  { id: 'e1', sentAt: new Date('2026-12-21T14:42:00Z'), toAddress: 'a@example.com', role: 'to' as const, subject: '147 customers to visit this week', kind: 'visit_reminder', result: 'sent' as const, error: '', runtime: 'render' },
  { id: 'e2', sentAt: new Date('2026-12-21T13:00:00Z'), toAddress: 'b@example.com', role: 'cc' as const, subject: 'Selection Sheet: Ann', kind: 'selection_sheet', result: 'failed' as const, error: 'SES error: x', runtime: 'lambda:ops' }
];
const asked: { list: EmailQuery[]; summary: EmailQuery[] } = { list: [], summary: [] };
let fails = false;
const data = {
  listEmails: async (q: EmailQuery) => { asked.list.push(q); if (fails) throw new Error('db down'); return { rows: ROWS, total: 2 }; },
  summaryFor: async (q: EmailQuery) => { asked.summary.push(q); return { total: 2, failed: 1, byKind: { visit_reminder: 1, selection_sheet: 1 } }; }
};

let server: Server; let base = '';
let current: { id: string; permissions: string[] } = { id: 'adm1', permissions: [] };
beforeAll(async () => {
  const app = express();
  const authenticate: express.RequestHandler = (req, _res, next) => { req.userId = current.id; req.user = { ...current, type: 'staff' } as never; next(); };
  app.use('/api/email-log', createEmailLogRouter({ authenticate, data }));
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/email-log`;
});
afterAll(() => { server?.close(); });
beforeEach(() => { asked.list.length = 0; asked.summary.length = 0; fails = false; current = { id: 'adm1', permissions: ['view_email_log'] }; });

describe('who may read it', () => {
  it('answers 404 without the switch, whatever else the login holds', async () => {
    current = { id: 'adm1', permissions: ['manage_users', 'view_location_audit', 'send_notifications'] };
    const res = await fetch(base);
    expect(res.status).toBe(404);
    expect(asked.list).toEqual([]);
  });
  it('answers with the switch', async () => {
    const res = await fetch(base);
    expect(res.status).toBe(200);
  });
});

describe('what it sends', () => {
  it('sends the page, the total and the tiles, with the rows in the screen\'s words', async () => {
    const body = await (await fetch(base)).json();
    expect(body).toMatchObject({ total: 2, page: 1, limit: 50, summary: { total: 2, failed: 1 } });
    expect(body.rows[0]).toEqual({ id: 'e1', sentAt: '2026-12-21T14:42:00.000Z', to: 'a@example.com', role: 'to', subject: '147 customers to visit this week', kind: 'visit_reminder', result: 'sent', error: '', runtime: 'render' });
    expect(body.rows[1]).toMatchObject({ role: 'cc', result: 'failed', error: 'SES error: x', runtime: 'lambda:ops' });
  });
  it('passes the filters on, and the tiles ignore the feature and result', async () => {
    const url = `${base}?from=2026-12-21T06:00:00.000Z&to=2026-12-22T06:00:00.000Z&kind=visit_reminder&result=failed&q=ann&page=3&limit=25`;
    expect((await fetch(url)).status).toBe(200);
    expect(asked.list[0]).toMatchObject({ kind: 'visit_reminder', result: 'failed', q: 'ann', limit: 25, offset: 50 });
    expect(asked.list[0]!.from).toEqual(new Date('2026-12-21T06:00:00.000Z'));
    expect(asked.summary[0]).toEqual({ from: new Date('2026-12-21T06:00:00.000Z'), to: new Date('2026-12-22T06:00:00.000Z'), q: 'ann' });
  });
  it('ignores a feature or result it does not know and a page size that is not 25 / 50 / 100', async () => {
    await fetch(`${base}?kind=made_up&result=bounced&limit=7&page=-4`);
    expect(asked.list[0]).toMatchObject({ kind: undefined, result: undefined, limit: 50, offset: 0 });
  });
  it('refuses a date it can not read', async () => {
    const res = await fetch(`${base}?from=yesterday-ish`);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('date');
  });
  it('says so plainly when the read fails', async () => {
    fails = true;
    const res = await fetch(base);
    expect(res.status).toBe(500);
    expect((await res.json()).message).toMatch(/Couldn/);
  });
  it('has no way to write: nothing but a read is routed', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await fetch(base, { method })).status).toBe(404);
  });
});
