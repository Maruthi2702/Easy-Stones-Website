// @vitest-environment jsdom
// Download receipts for audit: the pop-up says what the ZIP will hold, starts it, and downloads it when ready.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listAudits: vi.fn(),
  previewAudit: vi.fn(),
  startAuditDownload: vi.fn(),
  getAudit: vi.fn(),
  auditPartLink: vi.fn()
}));
vi.mock('../cardReceiptsApi', () => api);

const { default: AuditDialog } = await import('./AuditDialog');

const audit = (over: Record<string, unknown> = {}) => ({
  id: 'a1', from: '2026-01-01', to: '2026-12-31', bank: '', includeVoided: false, status: 'working', totalFiles: 10, doneFiles: 4, totalBytes: 5_000_000,
  error: '', createdAt: '2026-12-09T10:00:00Z', readyAt: null, expiresAt: null,
  parts: [{ n: 1, name: 'receipts-2026-amex-encore.zip', files: 10, bytes: 5_000_000, done: false }], ...over
});

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listAudits.mockResolvedValue({ audits: [] });
  api.previewAudit.mockResolvedValue({ receipts: 120, files: 131, bytes: 60 * 1024 * 1024, noFile: 3, parts: 1 });
});
afterEach(cleanup);

describe('Download receipts for audit', () => {
  it('opens on this tax year, says what the ZIP will hold, and starts it', async () => {
    api.startAuditDownload.mockResolvedValue({ audit: audit(), receipts: 120, noFile: 3 });
    api.getAudit.mockResolvedValue({ audit: audit() });
    render(<AuditDialog today="2026-12-09" startBank="" onClose={() => {}} say={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Tax year 2026' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByText('120 receipts · 131 files')).toBeTruthy();
    expect(screen.getByText('About 60 MB, one ZIP')).toBeTruthy();
    expect(api.previewAudit).toHaveBeenLastCalledWith({ from: '2026-01-01', to: '2026-12-31', bank: '', includeVoided: false });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare download' }));
    expect(await screen.findByText('Preparing · 4 of 10 files')).toBeTruthy();
  });

  it('opens on a ZIP that is ready and downloads it', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'ready', doneFiles: 10, parts: [{ n: 1, name: 'receipts-2026-amex-encore.zip', files: 10, bytes: 5_000_000, done: true }] })] });
    api.auditPartLink.mockResolvedValue({ url: 'about:blank', name: 'receipts-2026-amex-encore.zip' });
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true });
    render(<AuditDialog today="2026-12-09" startBank="" onClose={() => {}} say={() => {}} />);
    expect(await screen.findByText('receipts-2026-amex-encore.zip')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('about:blank'));
    expect(api.auditPartLink).toHaveBeenCalledWith('a1', 1);
  });
});
