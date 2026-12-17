import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authFetch, fileBody } = vi.hoisted(() => ({ authFetch: vi.fn(), fileBody: vi.fn() }));
vi.mock('../../../api/authFetch', () => ({ authFetch }));
vi.mock('../../../api/stagedUpload', () => ({ fileBody }));
vi.mock('../../../config/api', () => ({ API_URL: 'http://api.test' }));

import { downloadUploadFile, importUpload, loadStatementChoices, loadStatementExport, loadStatements, loadTieOut, previewUpload, setUpCard } from './statementsApi';

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const bad = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });
const file = new File(['x'], 'a.xlsx');

beforeEach(() => { authFetch.mockReset(); fileBody.mockReset(); fileBody.mockResolvedValue('BODY'); });
afterEach(() => vi.restoreAllMocks());

describe('statementsApi: reads', () => {
  it('asks for the month, the export, the tie-out and the choices with the right addresses', async () => {
    authFetch.mockResolvedValue(ok({ fine: true }));
    await loadStatements('2026-11');
    await loadStatementExport('2026-11', 'encore');
    await loadTieOut('2026-11', 'amex');
    await loadStatementChoices('amex');
    expect(authFetch.mock.calls.map((c) => c[0])).toEqual([
      'http://api.test/api/card-receipts/statements?month=2026-11',
      'http://api.test/api/card-receipts/statements/export?month=2026-11&bank=encore',
      'http://api.test/api/card-receipts/statements/tie-out?month=2026-11&bank=amex',
      'http://api.test/api/card-receipts/statements/months?bank=amex'
    ]);
  });

  it('sets up a card with its bank and the replace choice', async () => {
    authFetch.mockResolvedValue(ok({ check: {} }));
    await setUpCard('12345', 'u1');
    await setUpCard('3992', 'u2', true, 'encore');
    expect(JSON.parse(authFetch.mock.calls[0][1].body)).toEqual({ digits: '12345', userId: 'u1', replace: false, issuer: 'amex' });
    expect(JSON.parse(authFetch.mock.calls[1][1].body)).toEqual({ digits: '3992', userId: 'u2', replace: true, issuer: 'encore' });
    expect(authFetch.mock.calls[0][1].method).toBe('POST');
  });
});

describe('statementsApi: uploads', () => {
  beforeEach(() => authFetch.mockResolvedValue(ok({ lines: 3 })));

  it('previews and imports with the file body, posting to their own addresses', async () => {
    expect(await previewUpload(file, {})).toEqual({ lines: 3 });
    await importUpload(file, {});
    expect(authFetch.mock.calls[0][0]).toContain('/statements/preview');
    expect(authFetch.mock.calls[1][0]).toContain('/statements/import');
    expect(authFetch.mock.calls[0][1]).toEqual({ method: 'POST', body: 'BODY' });
  });

  it('sends only the picks that name a person, and flags the ones to replace', async () => {
    await previewUpload(file, { '11111': 'u1', '22222': '', '33333': 'u3' }, ['33333'], 'encore');
    const [, kind, fields] = fileBody.mock.calls[0];
    expect(kind).toBe('statement');
    expect(fields.issuer).toBe('encore');
    expect(JSON.parse(fields.cards)).toEqual([
      { digits: '11111', userId: 'u1', replace: false },
      { digits: '33333', userId: 'u3', replace: true }
    ]);
  });

  it('sends no cards or choices when there are none', async () => {
    await previewUpload(file, {});
    expect(fileBody.mock.calls[0][2]).toEqual({ issuer: 'amex' });
  });

  it('sends the statement month the person picked, and nothing else about it', async () => {
    await importUpload(file, {}, [], 'encore', { statementMonth: '2026-11' });
    expect(fileBody.mock.calls[0][2]).toEqual({ issuer: 'encore', statementMonth: '2026-11' });
    await importUpload(file, {}, [], 'encore', {});
    expect(fileBody.mock.calls[1][2]).toEqual({ issuer: 'encore' });
  });
});

describe('statementsApi: failures', () => {
  it('says it could not reach the server, with status 0', async () => {
    authFetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(loadStatements('2026-11')).rejects.toMatchObject({ message: expect.stringContaining('Couldn’t reach the server'), status: 0 });
  });

  it('carries the server\'s message and its extras on the error', async () => {
    authFetch.mockResolvedValue(bad(409, { message: 'Try again.', code: 'busy', problems: ['p1'], more: 2, digits: '12345' }));
    await expect(importUpload(file, {})).rejects.toMatchObject({
      message: 'Try again.', status: 409, code: 'busy', problems: ['p1'], more: 2, digits: '12345'
    });
  });

  it('falls back to the error field, then a status line, with empty extras', async () => {
    authFetch.mockResolvedValueOnce(bad(400, { error: 'Bad file' }));
    await expect(loadStatements('x')).rejects.toMatchObject({ message: 'Bad file', problems: [], more: 0, digits: '', code: '' });
    authFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error('not json'); } });
    await expect(loadStatements('x')).rejects.toMatchObject({ message: 'Something went wrong (500).', status: 500 });
  });

  it('tolerates a good answer that is not JSON', async () => {
    authFetch.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error('empty'); } });
    expect(await loadStatements('2026-11')).toEqual({});
  });
});

describe('statementsApi: an upload’s own file', () => {
  const fileRes = (disposition: string | null) => ({ ok: true, status: 200, headers: { get: () => disposition }, blob: async () => new Blob(['x']) });

  it('asks for the upload’s file and takes its name from the answer', async () => {
    authFetch.mockResolvedValue(fileRes(`attachment; filename="a b.xlsx"; filename*=UTF-8''Amex%20Nov%20%E2%80%93%20a.xlsx`));
    const got = await downloadUploadFile('i 1');
    expect(authFetch.mock.calls[0][0]).toBe('http://api.test/api/card-receipts/statements/uploads/i%201/file');
    expect(got.name).toBe('Amex Nov – a.xlsx');
    expect(await got.blob.text()).toBe('x');
  });

  it('falls back to a plain name when the answer names none or a broken one', async () => {
    authFetch.mockResolvedValueOnce(fileRes(null));
    expect((await downloadUploadFile('i1')).name).toBe('statement.xlsx');
    authFetch.mockResolvedValueOnce(fileRes(`attachment; filename*=UTF-8''%E0%A4%A`));
    expect((await downloadUploadFile('i1')).name).toBe('statement.xlsx');
  });

  it('says why when the server refuses, and when it can’t be reached', async () => {
    authFetch.mockResolvedValueOnce(bad(404, { message: 'That upload’s file isn’t kept.' }));
    await expect(downloadUploadFile('i1')).rejects.toThrow('That upload’s file isn’t kept.');
    authFetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error('not json'); } });
    await expect(downloadUploadFile('i1')).rejects.toThrow('Something went wrong (500).');
    authFetch.mockRejectedValueOnce(new Error('offline'));
    await expect(downloadUploadFile('i1')).rejects.toThrow(/Couldn’t reach the server/);
  });
});
