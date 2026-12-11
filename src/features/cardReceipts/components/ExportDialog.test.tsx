// @vitest-environment jsdom
// Export… follows a statement picked in Period (2026-12-11): its bank, its name in the Period list, its file name, and the choice handed on.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import ExportDialog from './ExportDialog';

afterEach(cleanup);

const open = (statement: { issuer: 'amex' | 'encore'; month: string } | null, onExport = vi.fn(async () => {})) => {
  render(<ExportDialog month="2026-11" statement={statement} canExport canExportAll startBank="encore" onExport={onExport} onClose={() => {}} />);
  return onExport;
};

describe('Export… with a statement picked', () => {
  it('names the statement as the period and the file after it, on its own bank', () => {
    open({ issuer: 'amex', month: '2026-11' });
    expect(screen.getByText('card-receipts-statement-2026-11-amex.xlsx')).toBeTruthy();
    expect(screen.getByText('Amex, November 2026 statement')).toBeTruthy();
  });
  it('hands the statement’s bank on, whatever the Card filter said', async () => {
    const onExport = open({ issuer: 'amex', month: '2026-11' });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(onExport).toHaveBeenCalledWith({ bank: 'amex', months: 'month', format: 'xlsx' }));
  });
  it('without a statement it is the month and the Card filter, as before', () => {
    open(null);
    expect(screen.getByText('card-receipts-2026-11-encore.xlsx')).toBeTruthy();
  });
});
