import { describe, expect, it } from 'vitest';
import { bodyFieldsOf, bodyFor, declaredWrites, inlineWrites, pathsOf, plan, routerWrites, skipReason, valueFor } from './auditRoutes.ts';

const router = `
  router.get('/a', async (req, res) => { res.json({}); });
  router.post('/', authenticate, async (req, res) => {
    const { name, assignedTo = '', ...rest } = req.body ?? {};
    const date = req.body.date;
  });
  router.patch('/:id/status', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = body.status; const note = body?.note;
  });
  router.delete('/:id', async (req, res) => { res.json({ ok: true }); });
`;

describe('finding write routes', () => {
  it('reads POST / PUT / PATCH / DELETE of a router under its prefix, and leaves GETs alone', () => {
    const found = routerWrites('/api/things', router);
    expect(found.map((f) => `${f.method} ${f.route}`)).toEqual(['POST /api/things', 'PATCH /api/things/:id/status', 'DELETE /api/things/:id']);
  });
  it('reads a path given as an array, and skips one built from a template', () => {
    const server = `app.post(['/api/customers/import/preview', '/api/admin/customers/import/preview'], verifyToken, async () => {});
      app.put(\`/api/x/\${id}\`, h); app.delete('/api/y/:id', h); app.get('/api/z', h); router.post('/not-the-app', h);`;
    expect(inlineWrites(server).map((f) => `${f.method} ${f.route}`)).toEqual(['POST /api/customers/import/preview', 'POST /api/admin/customers/import/preview', 'DELETE /api/y/:id']);
    expect(pathsOf("['/a', \"/b\"]")).toEqual(['/a', '/b']);
  });
  it('counts declarations, a route with two paths once', () => {
    expect(declaredWrites(router)).toBe(3);
    expect(declaredWrites("app.post(['/a', '/b'], h); app.get('/c', h);")).toBe(1);
  });
});

describe('the body a handler would read', () => {
  it('collects fields from req.body.x, destructuring (skipping rest) and a local body alias', () => {
    const [post, patch] = routerWrites('/api/things', router);
    expect(bodyFieldsOf(post.snippet).sort()).toEqual(['assignedTo', 'date', 'name']);
    expect(bodyFieldsOf(patch.snippet).sort()).toEqual(['note', 'status']);
  });
  it('does not read one route’s fields into the next', () => {
    const [, , del] = routerWrites('/api/things', router);
    expect(bodyFieldsOf(del.snippet)).toEqual([]);
  });
  it('fills each field with something that fits its name', () => {
    expect(valueFor('customerId')).toBe('aaaaaaaaaaaaaaaaaaaaaaaa');
    expect(valueFor('email')).toBe('audit@example.test');
    expect(valueFor('followUpDate')).toBe('2026-12-01');
    expect(valueFor('month')).toBe('2026-12');
    expect(valueFor('amount')).toBe(5);
    expect(valueFor('ids')).toEqual([]);
    expect(valueFor('isActive')).toBe(true);
    expect(valueFor('note')).toBe('x');
  });
  it('prefers a value the seeded data knows, and falls back to the name’s guess', () => {
    const known = (f: string) => (f === 'customerId' ? 'real-id' : undefined);
    expect(bodyFor('const { customerId, note } = req.body;', known)).toEqual({ customerId: 'real-id', note: 'x' });
  });
  it('builds the body object', () => {
    expect(bodyFor('const { customerId, note } = req.body;')).toEqual({ customerId: 'aaaaaaaaaaaaaaaaaaaaaaaa', note: 'x' });
  });
});

describe('what is never called', () => {
  it('skips routes that reach outside, with a reason, and lists the rest once each', () => {
    expect(skipReason('/api/permits/refresh')).toMatch(/county/);
    expect(skipReason('/api/permitsx')).toBeNull();
    expect(skipReason('/api/assistant/turn')).toMatch(/Anthropic/);
    const out = plan([
      { method: 'POST', route: '/api/permits/refresh', snippet: '', source: 'a' },
      { method: 'POST', route: '/api/things', snippet: 'req.body.name', source: 'b' },
      { method: 'POST', route: '/api/things', snippet: 'req.body.other', source: 'b' }
    ]);
    expect(out.skipped).toHaveLength(1);
    expect(out.routes).toEqual([{ method: 'POST', route: '/api/things', source: 'b', body: { name: 'x' } }]);
  });
});
