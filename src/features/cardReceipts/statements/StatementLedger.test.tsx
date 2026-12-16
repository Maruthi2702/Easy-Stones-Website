// @vitest-environment jsdom
// The statement's ledger: every figure, the bank-summary badge both ways, the missing pill with and without receipts missing,
// Download busy, and the phone's fold that is remembered on the device.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StatementLedger from './StatementLedger';

const ledger = {
  charges: { count: 1200, cents: 123456 }, interest: { count: 0, cents: 0 }, total: { count: 1200, cents: 123456 },
  credits: { count: 3, cents: -5000 }, payments: { count: 2, cents: -90000 }
} as never;
const base = { ledger, uploaded: 'Last uploaded Dec 11', match: null, missing: null, onShowMissing: () => {}, download: null, isPhone: false, lines: 1 };
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('StatementLedger', () => {
  it('lists the figures, leaves interest out when there is none, and shows nothing optional it was not given', () => {
    render(<StatementLedger {...base} />);
    expect(screen.getByText(/Charges · 1,200/)).toBeTruthy();
    expect(screen.queryByText(/Interest/)).toBeNull();
    expect(screen.getByText(/Not in the P&L/)).toBeTruthy();
    expect(screen.queryByText(/receipts missing/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('shows interest when there is some, the matching badge in both states, and a pill that shows the missing ones', () => {
    const onShowMissing = vi.fn();
    const { rerender } = render(<StatementLedger {...base} ledger={{ ...(ledger as object), interest: { count: 2, cents: 900 } } as never}
      match={{ ok: true, text: 'Matches Amex’s summary', title: 't' }} missing={{ count: 1234, cents: 98765 }} onShowMissing={onShowMissing} />);
    expect(screen.getByText(/Interest · 2/)).toBeTruthy();
    expect(screen.getByText('Matches Amex’s summary').className).toMatch(/is-ok/);
    fireEvent.click(screen.getByRole('button', { name: /receipts missing/ }));
    expect(onShowMissing).toHaveBeenCalled();
    rerender(<StatementLedger {...base} match={{ ok: false, text: 'Doesn’t match', title: 't' }} missing={{ count: 0, cents: 0 }} />);
    expect(screen.getByText('Doesn’t match').className).toMatch(/is-off/);
    expect(screen.getByText('No receipts missing')).toBeTruthy();
  });

  it('has a Download that locks while it works', () => {
    const onClick = vi.fn();
    const { rerender } = render(<StatementLedger {...base} download={{ label: 'Download November statement', busy: false, onClick }} />);
    fireEvent.click(screen.getByRole('button', { name: /Download November statement/ }));
    expect(onClick).toHaveBeenCalled();
    rerender(<StatementLedger {...base} download={{ label: 'Download November statement', busy: true, onClick }} />);
    expect((screen.getByRole('button', { name: /Download November statement/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('on a phone starts folded, opens to the rows, and remembers the choice', () => {
    const download = { label: 'Download', busy: false, onClick: () => {} };
    const { unmount } = render(<StatementLedger {...base} isPhone lines={1} download={download} />);
    expect(screen.getByText(/Statement total · 1 line$/)).toBeTruthy();
    expect(screen.queryByText(/Charges ·/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show ledger/ }));
    expect(screen.getByText(/= Total/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download/ })).toBeTruthy();
    expect(window.localStorage.getItem('ccr-statements-ledger')).toBe('open');
    unmount();
    render(<StatementLedger {...base} isPhone lines={5} />);
    expect(screen.getByText(/Statement total · 5 lines/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Hide ledger/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide ledger/ }));
    expect(window.localStorage.getItem('ccr-statements-ledger')).toBe('folded');
  });

  it('still works when the device will not remember', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    render(<StatementLedger {...base} isPhone />);
    fireEvent.click(screen.getByRole('button', { name: /Show ledger/ }));
    expect(screen.getByRole('button', { name: /Hide ledger/ })).toBeTruthy();
  });
});
