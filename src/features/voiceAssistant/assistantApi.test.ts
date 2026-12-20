// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authFetch = vi.fn();
vi.mock('../../api/authFetch', () => ({ authFetch: (...args: unknown[]) => authFetch(...args) }));

const api = await import('./assistantApi');

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const REQUEST = { text: 'log a visit at Smith Granite', today: '2026-11-28' };
const DRAFT = { customerQuery: 'Smith Granite', cityHint: '', visitType: '', visitDate: '', notes: '', outcome: '', followUp: '', followUpDate: '' };

beforeEach(() => { authFetch.mockReset(); api.resetWordsCache(); window.localStorage.clear(); vi.useRealTimers(); });
afterEach(() => vi.useRealTimers());

describe('postTurn', () => {
  it('sends the words and today, and returns the draft', async () => {
    authFetch.mockResolvedValue(reply(200, { ok: true, draft: DRAFT }));
    const r = await api.postTurn({ ...REQUEST, asking: 'type', draft: DRAFT });
    expect(r).toEqual({ ok: true, draft: DRAFT });
    const [url, init] = authFetch.mock.calls[0];
    expect(String(url)).toContain('/api/assistant/turn');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ ...REQUEST, asking: 'type', draft: DRAFT });
  });
  it('passes on the model failures the server reports as 200', async () => {
    for (const reason of ['empty', 'refused', 'unreadable', 'failed', 'busy']) {
      authFetch.mockResolvedValue(reply(200, { ok: false, reason, message: 'x' }));
      expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason });
    }
  });
  it('treats an unknown failure or a body with no draft as "failed"', async () => {
    authFetch.mockResolvedValue(reply(200, { ok: false, reason: 'weird', message: '' }));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'failed' });
    authFetch.mockResolvedValue(reply(200, { ok: true }));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'failed' });
  });
  it('maps 429, 503, 401/403, other errors and no signal', async () => {
    authFetch.mockResolvedValue(reply(429, { message: 'Daily limit', retryAfterSeconds: 120 }));
    expect(await api.postTurn(REQUEST)).toEqual({ ok: false, reason: 'limit', message: 'Daily limit', retryAfterSeconds: 120 });
    authFetch.mockResolvedValue(reply(503, {}));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'unavailable' });
    authFetch.mockResolvedValue(reply(403, {}));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'forbidden' });
    authFetch.mockResolvedValue(reply(401, {}));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'forbidden' });
    authFetch.mockResolvedValue(reply(500, {}));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'failed' });
    authFetch.mockResolvedValue(reply(400, { message: 'Bad body' }));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'failed', message: 'Bad body' });
    authFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'network' });
  });
  it('survives an answer that is not JSON', async () => {
    authFetch.mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('html'); } });
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, reason: 'failed' });
  });
});

describe('the cached word list', () => {
  const V1 = { version: 'v1', hints: ['Calacatta Gold', 'Quartzite'] };
  const V2 = { version: 'v2', hints: ['Calacatta Gold', 'Taj Mahal'] };

  it('loads once, keeps it in memory and in storage, and answers from the cache after', async () => {
    authFetch.mockResolvedValue(reply(200, V1));
    expect(await api.loadWords()).toEqual(V1);
    expect(JSON.parse(window.localStorage.getItem('assistant.words.v1')!)).toEqual(V1);
    expect(await api.loadWords()).toEqual(V1);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });
  it('starts from storage after a restart, then re-reads when the cache is old', async () => {
    window.localStorage.setItem('assistant.words.v1', JSON.stringify(V1));
    expect(api.cachedWords()).toEqual(V1);
    authFetch.mockResolvedValue(reply(200, V2));
    expect(await api.loadWords()).toEqual(V2);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });
  it('replaces the copy only when the version differs', async () => {
    authFetch.mockResolvedValue(reply(200, V1));
    await api.loadWords();
    authFetch.mockResolvedValue(reply(200, { version: 'v1', hints: ['changed but same version'] }));
    expect(await api.loadWords({ force: true })).toEqual(V1);
    authFetch.mockResolvedValue(reply(200, V2));
    expect(await api.loadWords({ force: true })).toEqual(V2);
    expect(JSON.parse(window.localStorage.getItem('assistant.words.v1')!)).toEqual(V2);
  });
  it('asks again after the refresh time has passed', async () => {
    vi.useFakeTimers();
    authFetch.mockResolvedValue(reply(200, V1));
    await api.loadWords();
    vi.setSystemTime(Date.now() + api.WORDS_REFRESH_MS + 1000);
    authFetch.mockResolvedValue(reply(200, V2));
    expect(await api.loadWords()).toEqual(V2);
  });
  it('keeps the cached list when the server fails or is unreachable', async () => {
    authFetch.mockResolvedValue(reply(200, V1));
    await api.loadWords();
    authFetch.mockResolvedValue(reply(500, {}));
    expect(await api.loadWords({ force: true })).toEqual(V1);
    authFetch.mockRejectedValue(new Error('offline'));
    expect(await api.loadWords({ force: true })).toEqual(V1);
    authFetch.mockResolvedValue(reply(200, { nonsense: true }));
    expect(await api.loadWords({ force: true })).toEqual(V1);
  });
  it('is null with nothing cached and the server down', async () => {
    authFetch.mockRejectedValue(new Error('offline'));
    expect(await api.loadWords()).toBeNull();
  });
  it('shares one request between callers at the same time', async () => {
    authFetch.mockResolvedValue(reply(200, V1));
    await Promise.all([api.loadWords(), api.loadWords(), api.loadWords()]);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });
  it('forgets everything on sign-out', async () => {
    authFetch.mockResolvedValue(reply(200, V1));
    await api.loadWords();
    api.resetWordsCache();
    expect(api.cachedWords()).toBeNull();
    expect(window.localStorage.getItem('assistant.words.v1')).toBeNull();
  });
  it('ignores a damaged stored copy', () => {
    window.localStorage.setItem('assistant.words.v1', '{not json');
    expect(api.cachedWords()).toBeNull();
    window.localStorage.setItem('assistant.words.v1', JSON.stringify({ version: 1 }));
    expect(api.cachedWords()).toBeNull();
  });
});

describe('buildHints', () => {
  it('puts the rep\'s recent customers first, then the company words, with no repeats', () => {
    const hints = api.buildHints({ version: 'v', hints: ['Calacatta Gold', 'smith granite', 'Quartzite'] }, ['Smith Granite', 'Cascade Fabrication']);
    expect(hints).toEqual(['Smith Granite', 'Cascade Fabrication', 'Calacatta Gold', 'Quartzite']);
  });
  it('caps at 100 and drops blanks', () => {
    const many = Array.from({ length: 150 }, (_, i) => `Word ${i}`);
    const hints = api.buildHints({ version: 'v', hints: ['', '  ', ...many] }, ['Recent']);
    expect(hints.length).toBe(100);
    expect(hints[0]).toBe('Recent');
    expect(hints).not.toContain('');
  });
  it('works with no list at all', () => {
    expect(api.buildHints(null, ['Smith Granite'])).toEqual(['Smith Granite']);
    expect(api.buildHints(undefined)).toEqual([]);
  });
});

describe('the server hearing the recording (2026-12-19)', () => {
  it('passes on what the server heard, on a good turn and a failed one', async () => {
    authFetch.mockResolvedValue(reply(200, { ok: true, draft: DRAFT, heard: ' Visited Smith Granite ' }));
    expect(await api.postTurn({ ...REQUEST, audio: { data: 'AAAA', mime: 'audio/wav' }, hints: ['Smith Granite'] })).toEqual({ ok: true, draft: DRAFT, heard: 'Visited Smith Granite' });
    expect(JSON.parse(authFetch.mock.calls[0][1].body)).toMatchObject({ audio: { data: 'AAAA', mime: 'audio/wav' }, hints: ['Smith Granite'] });
    authFetch.mockResolvedValue(reply(200, { ok: false, reason: 'failed', message: 'x', heard: 'Visited Smith Granite' }));
    expect(await api.postTurn(REQUEST)).toMatchObject({ ok: false, heard: 'Visited Smith Granite' });
  });
  it('knows whether the server hears recordings from the word list, and notices the switch even when the words are the same', async () => {
    expect(api.serverHearsAudio()).toBe(false);
    authFetch.mockResolvedValue(reply(200, { version: 'v1', hints: ['Quartz'] }));
    await api.loadWords({ force: true });
    expect(api.serverHearsAudio()).toBe(false);
    authFetch.mockResolvedValue(reply(200, { version: 'v1', hints: ['Quartz'], cloudSpeech: true }));
    await api.loadWords({ force: true });
    expect(api.serverHearsAudio()).toBe(true);
    authFetch.mockResolvedValue(reply(200, { version: 'v1', hints: ['Quartz'], cloudSpeech: false }));
    await api.loadWords({ force: true });
    expect(api.serverHearsAudio()).toBe(false);
  });
});

describe('loadNearby (Easy)', () => {
  it('asks with the reading, rounded accuracy and the one to skip, and keeps only good rows', async () => {
    authFetch.mockResolvedValue(reply(200, { customers: [{ id: 'a', label: 'A', city: '', miles: 1 }, { id: 2 }, null], rough: true, tracked: false }));
    const r = await api.loadNearby({ lat: 47.6, lng: -122.3, accuracy: 12.7, today: '2026-12-20', skip: ['x'] });
    expect(r).toEqual({ customers: [{ id: 'a', label: 'A', city: '', miles: 1 }], rough: true, tracked: false });
    const url = String(authFetch.mock.calls[0][0]);
    expect(url).toContain('/api/assistant/nearby?today=2026-12-20&lat=47.6&lng=-122.3&accuracy=13&skip=x');
  });
  it('asks without a location when there is none', async () => {
    authFetch.mockResolvedValue(reply(200, { customers: [] }));
    expect(await api.loadNearby({ today: '2026-12-20' })).toEqual({ customers: [], rough: false, tracked: false });
    expect(String(authFetch.mock.calls[0][0])).not.toContain('lat=');
  });
  it('is null on an error, a bad answer, no signal or a slow server — never throws', async () => {
    authFetch.mockResolvedValue(reply(500, {}));
    expect(await api.loadNearby({ today: '2026-12-20' })).toBeNull();
    authFetch.mockResolvedValue(reply(200, { customers: 'no' }));
    expect(await api.loadNearby({ today: '2026-12-20' })).toBeNull();
    authFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await api.loadNearby({ today: '2026-12-20' })).toBeNull();
    vi.useFakeTimers();
    authFetch.mockImplementation((_u: string, init: { signal: AbortSignal }) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const slow = api.loadNearby({ today: '2026-12-20' });
    await vi.advanceTimersByTimeAsync(api.NEARBY_TIMEOUT_MS + 1);
    expect(await slow).toBeNull();
  });
  it('stops when the caller stops it', async () => {
    authFetch.mockImplementation((_u: string, init: { signal: AbortSignal }) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const c = new AbortController();
    const p = api.loadNearby({ today: '2026-12-20' }, c.signal);
    c.abort();
    expect(await p).toBeNull();
  });
});
