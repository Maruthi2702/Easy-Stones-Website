// @vitest-environment jsdom
// Export…: which Period and Format choices are open for each pair of switches, picking them, a custom range as the period,
// a refusal from the file builder, and the Card picker locking to a picked statement's bank until "All months".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExportDialog from './ExportDialog';

afterEach(cleanup);
const open = (over: Record<string, unknown> = {}, onExport = vi.fn(async () => {})) => {
  render(<ExportDialog month="2026-11" canExport canExportAll startBank="" onExport={onExport} onClose={() => {}} {...over} />);
  return onExport;
};
const choose = (trigger: string, option: RegExp | string) => {
  fireEvent.click(document.querySelector(trigger)!);
  fireEvent.click(screen.getByRole('option', { name: option }));
};
const download = () => fireEvent.click(screen.getByRole('button', { name: 'Download' }));

describe('Export… choices', () => {
  it('starts on Excel for this month and hands on a Card pick', async () => {
    const onExport = open();
    choose('#ccr-ex-bank', /^Amex$/);
    download();
    await waitFor(() => expect(onExport).toHaveBeenCalledWith({ bank: 'amex', months: 'month', format: 'xlsx' }));
  });

  it('All months is offered with the Export all switch, and PDF is then off', async () => {
    const onExport = open();
    choose('#ccr-ex-months', 'All months');
    fireEvent.click(document.querySelector('#ccr-ex-format')!);
    expect((screen.getByRole('option', { name: 'PDF' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('option', { name: /Excel/ }));
    download();
    await waitFor(() => expect(onExport).toHaveBeenCalledWith({ bank: '', months: 'all', format: 'xlsx' }));
  });

  it('a PDF is for the one period: All months is greyed out once PDF is chosen', () => {
    open();
    choose('#ccr-ex-format', 'PDF');
    fireEvent.click(document.querySelector('#ccr-ex-months')!);
    expect((screen.getByRole('option', { name: 'All months' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('without Export all there is no Period field at all', () => {
    open({ canExportAll: false });
    expect(document.querySelector('#ccr-ex-months')).toBeNull();
  });

  it('a custom range is the period, in words', () => {
    open({ range: { from: '2026-11-03', to: '2026-11-20' } });
    expect(screen.getByText(/Nov 3/)).toBeTruthy();
    expect(screen.getByText(/card-receipts-/)).toBeTruthy();
  });

  it('with no month the period reads this month', () => {
    open({ month: '' });
    expect(screen.getByText('This month', { exact: false })).toBeTruthy();
  });

  it('shows why the file could not be built and stays open', async () => {
    const onExport = open({}, vi.fn(async () => { throw new Error('Too many receipts for one file'); }));
    download();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many receipts/);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('falls back to a plain message when the failure has none', async () => {
    open({}, vi.fn(async () => { throw new Error(''); }));
    download();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not build the file.');
  });

  it('a picked statement locks Card to its bank, and All months frees it', () => {
    open({ statement: { issuer: 'amex', month: '2026-11' } });
    expect((document.querySelector('#ccr-ex-bank') as HTMLButtonElement).disabled).toBe(true);
    choose('#ccr-ex-months', 'All months');
    expect((document.querySelector('#ccr-ex-bank') as HTMLButtonElement).disabled).toBe(false);
  });
});
