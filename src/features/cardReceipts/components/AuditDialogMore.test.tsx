// @vitest-environment jsdom
// Download receipts for audit, beyond the happy path: the quarter and a custom range, the card and voided choices, a preview that
// fails, a start that fails, a ZIP that won't open, the progress poll, and a failed or expired download.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ listAudits: vi.fn(), previewAudit: vi.fn(), startAuditDownload: vi.fn(), getAudit: vi.fn(), auditPartLink: vi.fn() }));
vi.mock('../cardReceiptsApi', () => api);
// The shared calendar is its own component with its own tests; here a plain box stands in so the range's handlers can be driven.
vi.mock('../../../components/shared/calendar/Calendar', () => ({
  DatePicker: ({ ariaLabel, value, onChange }: { ariaLabel: string; value: string; onChange: (v: string) => void }) =>
    <input aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
}));

const { default: AuditDialog } = await import('./AuditDialog');

const part = (over = {}) => ({ n: 1, name: 'receipts-2026.zip', files: 10, bytes: 5_000_000, done: true, ...over });
const audit = (over: Record<string, unknown> = {}) => ({
  id: 'a1', from: '2026-01-01', to: '2026-12-31', bank: '', includeVoided: false, status: 'working', totalFiles: 10, doneFiles: 4, totalBytes: 5_000_000,
  error: '', createdAt: '2026-12-09T10:00:00Z', readyAt: null, expiresAt: null, parts: [part({ done: false })], ...over
});
const dialog = (bank = '') => render(<AuditDialog today="2026-12-09" startBank={bank} onClose={() => undefined} say={() => undefined} />);
const lastPreview = () => api.previewAudit.mock.calls[api.previewAudit.mock.calls.length - 1]![0];

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.listAudits.mockResolvedValue({ audits: [] });
  api.previewAudit.mockResolvedValue({ receipts: 5, files: 6, bytes: 1024 * 1024, noFile: 0, parts: 1 });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('AuditDialog: choices', () => {
  it('opens on the bank the page was on, and a quarter, a card and voided receipts change what is asked', async () => {
    dialog('encore');
    await waitFor(() => expect(api.previewAudit).toHaveBeenCalled());
    expect(lastPreview()).toMatchObject({ bank: 'encore', from: '2026-01-01' });
    fireEvent.click(screen.getByRole('radio', { name: 'Q4 2026' }));
    await waitFor(() => expect(lastPreview()).toMatchObject({ from: '2026-10-01', to: '2026-12-31' }));
    fireEvent.click(screen.getByLabelText('Include voided receipts'));
    await waitFor(() => expect(lastPreview().includeVoided).toBe(true));
    fireEvent.click(screen.getByRole('radio', { name: 'Tax year 2026' }));
    await waitFor(() => expect(lastPreview()).toMatchObject({ from: '2026-01-01', to: '2026-12-31' }));
  });

  it('treats an unknown starting bank as both', async () => {
    dialog('other');
    await waitFor(() => expect(lastPreview().bank).toBe(''));
  });

  it('picks a card from its list', async () => {
    dialog();
    fireEvent.click(document.getElementById('ccr-aud-bank')!);
    fireEvent.click(await screen.findByRole('option', { name: 'Amex' }));
    await waitFor(() => expect(lastPreview().bank).toBe('amex'));
  });

  it('a custom range shows From and To, asks with them, and says what is wrong with a backwards one', async () => {
    dialog();
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    await waitFor(() => expect(lastPreview()).toMatchObject({ from: '2026-03-01', to: '2026-03-31' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-05-01' } });
    expect(await screen.findByText('The first day must be on or before the last day.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Prepare download' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('AuditDialog: failures', () => {
  it('shows a preview that could not be counted and keeps Prepare off', async () => {
    api.previewAudit.mockRejectedValue(new Error('Counting failed'));
    dialog();
    expect(await screen.findByText('Counting failed')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Prepare download' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Prepare off for a period with no receipts', async () => {
    api.previewAudit.mockResolvedValue({ receipts: 0, files: 0, bytes: 0, noFile: 0, parts: 0 });
    dialog();
    await waitFor(() => expect(screen.queryByText('Counting…')).toBeNull());
    expect((screen.getByRole('button', { name: 'Prepare download' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows why it could not start, and lets them try again', async () => {
    api.startAuditDownload.mockRejectedValueOnce(new Error('Too many downloads')).mockRejectedValueOnce(new Error(''));
    dialog();
    await screen.findByText('5 receipts · 6 files');
    fireEvent.click(screen.getByRole('button', { name: 'Prepare download' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Too many downloads');
    fireEvent.click(screen.getByRole('button', { name: 'Prepare download' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not start it.'));
  });

  it('shows why a ZIP would not open and re-enables its button', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'ready', doneFiles: 10, parts: [part()] })] });
    api.auditPartLink.mockRejectedValue(new Error('Link expired'));
    dialog();
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Link expired');
    expect((screen.getByRole('button', { name: 'Download' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('survives a list of earlier downloads that cannot be read', async () => {
    api.listAudits.mockRejectedValue(new Error('down'));
    dialog();
    expect(await screen.findByText('5 receipts · 6 files')).toBeTruthy();
  });
});

describe('AuditDialog: what a download can be', () => {
  it('says plurals for several ZIPs and an empty list for a period with no files', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'ready', parts: [part(), part({ n: 2, name: 'receipts-2026-2.zip', files: 1 })] })] });
    dialog();
    expect(await screen.findByText('Ready · 2 ZIPs')).toBeTruthy();
    expect(screen.getByText(/1 file ·/)).toBeTruthy();
    cleanup();
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'ready', parts: [] })] });
    dialog();
    expect(await screen.findByText(/no files in that period/)).toBeTruthy();
  });

  it('a failed one says why and Pick another period goes back to the choices', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'ready' })] });
    api.getAudit.mockResolvedValue({ audit: audit({ status: 'failed', error: 'S3 went away' }) });
    dialog();
    // A working one is shown while it is going; make it fail on the poll.
    cleanup();
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'working' })] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    dialog();
    expect(await screen.findByText('Preparing · 4 of 10 files')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText('It couldn’t be finished')).toBeTruthy();
    expect(screen.getByText('S3 went away')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pick another period' }));
    expect(await screen.findByRole('radio', { name: 'Tax year 2026' })).toBeTruthy();
  });

  it('an expired one says so', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'queued' })] });
    api.getAudit.mockResolvedValueOnce({ audit: audit({ status: 'expired', error: '' }) });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    dialog();
    expect(await screen.findByText('Preparing · 4 of 10 files')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText('This download has expired')).toBeTruthy();
  });

  // Today's behaviour, pinned so a change is noticed: one failed poll is swallowed and the dialog does not poll again
  // (the poll's effect only re-runs when the audit changes), so it stays on "Preparing" until it is reopened.
  it('a failed poll is swallowed and polling does not resume by itself', async () => {
    api.listAudits.mockResolvedValue({ audits: [audit({ status: 'queued' })] });
    api.getAudit.mockRejectedValue(new Error('blip'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    dialog();
    expect(await screen.findByText('Preparing · 4 of 10 files')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(api.getAudit).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Preparing · 4 of 10 files')).toBeTruthy();
  });
});
