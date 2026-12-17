// @vitest-environment jsdom
// The uploads log's Download (2026-12-17): the uploaded file itself, offered only to people who may export, only for an upload whose
// copy was kept, on a computer's table and on a phone's rows; a failed download says why.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { StatementsView } from './statementsApi';

const api = vi.hoisted(() => ({ loadStatements: vi.fn(), loadStatementExport: vi.fn(), downloadUploadFile: vi.fn() }));
vi.mock('./statementsApi', async (orig) => ({ ...(await orig<typeof import('./statementsApi')>()), ...api }));
vi.mock('./statementExcel', () => ({ writeStatementExcel: vi.fn(async () => {}) }));
vi.mock('./AmexUploadForm', () => ({ default: () => null }));
const { default: StatementsPanel, clearStatementsCache } = await import('./StatementsPanel');

const up = (o: Record<string, unknown> = {}) => ({ id: 'i1', issuer: 'amex', fileName: 'Amex Nov.xlsx', periodFrom: '2026-10-30', periodTo: '2026-11-27', statementMonth: '2026-11',
  lines: 4, added: 4, chargesCents: 6940, byName: 'Karunakar', at: '2026-11-28T17:00:00Z', hasFile: true, ...o });
const view = () => ({
  lines: [], unknownCards: [], unheldCards: [], missingNow: { count: 0, cents: 0 },
  missingByBank: { amex: { count: 0, cents: 0 }, encore: { count: 0, cents: 0 } },
  imports: [up()], monthImports: [up(), up({ id: 'i2', fileName: 'old.xlsx', hasFile: false, at: '2026-11-20T10:00:00Z' })],
  people: [], missingFrom: '2026-10-26'
}) as unknown as StatementsView;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const base = { month: '2026-11', today: '2026-11-20', isPhone: false, canCards: false, onOpenCards: vi.fn(), onSaved: vi.fn() };
const mount = async (over: Record<string, unknown> = {}) => { render(<StatementsPanel {...base} {...over} />); await flush(); };
let clicked: { href: string; download: string }[] = [];

beforeEach(() => {
  clearStatementsCache(); window.localStorage.clear(); Element.prototype.scrollIntoView = () => {};
  api.loadStatements.mockResolvedValue(view());
  api.downloadUploadFile.mockResolvedValue({ blob: new Blob(['x']), name: 'Amex Nov.xlsx' });
  clicked = [];
  URL.createObjectURL = vi.fn(() => 'blob:file'); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ href: this.href, download: this.download }); });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('Download on the uploads log', () => {
  it('saves the upload’s own file under the name the server gives', async () => {
    await mount({ canExport: true });
    fireEvent.click(screen.getByRole('button', { name: 'Download Amex Nov.xlsx' }));
    await flush();
    expect(api.downloadUploadFile).toHaveBeenCalledWith('i1');
    expect(clicked).toEqual([{ href: 'blob:file', download: 'Amex Nov.xlsx' }]);
  });

  it('says "Not kept" for an upload with no copy, and offers one button for the one with a copy', async () => {
    await mount({ canExport: true });
    expect(screen.getAllByRole('button', { name: /^Download Amex Nov/ })).toHaveLength(1);
    expect(screen.getByText('Not kept')).toBeTruthy();
  });

  it('shows nothing to someone who can’t export', async () => {
    await mount({ canExport: false });
    expect(screen.queryByRole('button', { name: /^Download Amex Nov/ })).toBeNull();
    expect(screen.queryByText('Not kept')).toBeNull();
  });

  it('is in the phone’s folded uploads too', async () => {
    await mount({ canExport: true, isPhone: true });
    fireEvent.click(screen.getByText(/uploads/i));
    fireEvent.click(screen.getByRole('button', { name: 'Download Amex Nov.xlsx' }));
    await flush();
    expect(api.downloadUploadFile).toHaveBeenCalledWith('i1');
  });

  it('shows why a download failed and saves nothing', async () => {
    api.downloadUploadFile.mockRejectedValueOnce(new Error('That upload’s file isn’t kept.'));
    await mount({ canExport: true });
    fireEvent.click(screen.getByRole('button', { name: 'Download Amex Nov.xlsx' }));
    await flush();
    expect(screen.getByRole('alert').textContent).toBe('That upload’s file isn’t kept.');
    expect(clicked).toEqual([]);
  });
});
