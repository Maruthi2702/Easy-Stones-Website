import { afterEach, describe, expect, it, vi } from 'vitest';

let next: () => Promise<Response> = async () => new Response('{}');
const seen: string[] = [];
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string) => { seen.push(u); return next(); }, resetSessionExpiredGuard() {} }));
const { loadEmail, loadEmails } = await import('./emailLogApi');

afterEach(() => { seen.length = 0; });

describe('loadEmails', () => {
  it('sends only the filters that are set', async () => {
    next = async () => new Response(JSON.stringify({ total: 0, page: 1, limit: 50, summary: { total: 0, failed: 0, byKind: {} }, rows: [] }));
    await loadEmails({ kind: 'supplier', result: '', q: '', page: 2, limit: 25 });
    const url = new URL(seen[0]!, 'http://x');
    expect(url.pathname).toBe('/api/email-log');
    expect([...url.searchParams.keys()].sort()).toEqual(['kind', 'limit', 'page']);
  });
  it('turns a network failure into words, but lets an abort through', async () => {
    next = async () => { throw new TypeError('Failed to fetch'); };
    await expect(loadEmails({ page: 1, limit: 50 })).rejects.toThrow(/Couldn’t reach the server/);
    next = async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
    await expect(loadEmails({ page: 1, limit: 50 })).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('shows the server\'s own message, or the status when it gave none', async () => {
    next = async () => new Response(JSON.stringify({ message: 'Not found.' }), { status: 404 });
    await expect(loadEmails({ page: 1, limit: 50 })).rejects.toThrow('Not found.');
    next = async () => new Response('not json', { status: 502 });
    await expect(loadEmails({ page: 1, limit: 50 })).rejects.toThrow('Something went wrong (502).');
  });
});

describe('loadEmail', () => {
  it('asks for one row by its id, encoded', async () => {
    next = async () => new Response(JSON.stringify({ email: { id: 'x' }, message: { state: 'none' } }));
    expect(await loadEmail('abc/../def')).toMatchObject({ message: { state: 'none' } });
    expect(new URL(seen[0]!, 'http://x').pathname).toBe('/api/email-log/abc%2F..%2Fdef');
  });
  it('shows the server\'s message on a failure', async () => {
    next = async () => new Response(JSON.stringify({ message: 'That email isn’t in the log.' }), { status: 404 });
    await expect(loadEmail('x')).rejects.toThrow('That email isn’t in the log.');
  });
});
