// @vitest-environment jsdom
// The Expenses period field: a month, a custom range (clamped to a year, applied only on Apply), a statement (one bank, a list or an error),
// "Waiting for me"'s narrow-only form, and a device that won't remember the bank. The calendars are plain stand-ins so each rule is the field's own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ loadStatementChoices: vi.fn() }));
vi.mock('../statements/statementsApi', () => api);
vi.mock('../../../components/shared/calendar/Calendar', () => ({
  DatePicker: ({ ariaLabel, value, onChange }: { ariaLabel: string; value: string; onChange: (v: string) => void }) =>
    <input aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />,
  MonthPicker: ({ value, onChange, extra }: { value: string; onChange: (v: string) => void; extra: { label: string; onClick: () => void }[] }) => (
    <div><span>month {value}</span><button type="button" onClick={() => onChange('2026-10')}>pick October</button>
      {extra.map((x) => <button key={x.label} type="button" onClick={x.onClick}>{x.label}</button>)}</div>)
}));
import PeriodField, { periodWords } from './PeriodField';

const choices = { months: [{ month: '2026-11', lines: 1, from: '2026-10-30', to: '2026-11-27' }, { month: '2026-10', lines: 640, from: '', to: '' }], notOnStatement: 1 };
beforeEach(() => { localStorage.clear(); api.loadStatementChoices.mockResolvedValue(choices); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

const mount = (over: Record<string, unknown> = {}) => {
  const fns = { onMonth: vi.fn(), onRange: vi.fn(), onStatement: vi.fn() };
  const view = render(<PeriodField month="2026-11" range={null} today="2026-12-11" {...fns} canStatements {...over} />);
  return { ...fns, ...view };
};
const from = () => screen.getByLabelText('From') as HTMLInputElement;
const to = () => screen.getByLabelText('To') as HTMLInputElement;

describe('periodWords', () => {
  it('words a period, or nothing without both ends', () => {
    expect(periodWords('2026-10-30', '2026-11-27')).toBe('Oct 30 – Nov 27');
    expect(periodWords('2026-10-30', null)).toBe('');
    expect(periodWords(null, '2026-11-27')).toBe('');
  });
});

describe('PeriodField custom range', () => {
  it('opens from the calendar, starts on the month, applies only on Apply and goes back to the month', () => {
    const { onRange, onMonth } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Custom range…' }));
    expect(screen.getByText('Period · Custom range')).toBeTruthy();
    expect(from().value).toBe('2026-11-01');
    expect(to().value).toBe('2026-11-30');
    expect(onRange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onRange).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-11-30' });
    fireEvent.click(screen.getByRole('button', { name: 'Pick a month' }));
    expect(onMonth).not.toHaveBeenCalled();
    expect(screen.getByText('month 2026-11')).toBeTruthy();
  });

  it('stops the end at today when the month is the current one', () => {
    mount({ month: '2026-12' });
    fireEvent.click(screen.getByRole('button', { name: 'Custom range…' }));
    expect(to().value).toBe('2026-12-11');
  });

  it('keeps From before To and the two within a year of each other', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Custom range…' }));
    fireEvent.change(from(), { target: { value: '2026-12-01' } });
    expect(to().value).toBe('2026-12-01');
    fireEvent.change(to(), { target: { value: '2026-11-01' } });
    expect(from().value).toBe('2026-11-01');
    fireEvent.change(from(), { target: { value: '2024-01-01' } });
    expect(to().value).toBe('2024-12-31');
    fireEvent.change(to(), { target: { value: '2024-01-01' } });
    expect(from().value).toBe('2024-01-01');
    fireEvent.change(to(), { target: { value: '2026-06-01' } });
    expect(from().value).toBe('2025-06-01');
    fireEvent.change(from(), { target: { value: '' } });
    fireEvent.change(to(), { target: { value: '' } });
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows an applied range, and going back returns to the month of its end', () => {
    const { onMonth } = mount({ range: { from: '2026-09-01', to: '2026-10-15' } });
    expect(from().value).toBe('2026-09-01');
    fireEvent.click(screen.getByRole('button', { name: 'Pick a month' }));
    expect(onMonth).toHaveBeenCalledWith('2026-10');
  });

  it('a month picked in the calendar goes straight to the page', () => {
    const { onMonth } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'pick October' }));
    expect(onMonth).toHaveBeenCalledWith('2026-10');
  });

  it('offers no statement button without the switch or without a handler', () => {
    mount({ canStatements: false });
    expect(screen.queryByRole('button', { name: 'Statement month…' })).toBeNull();
    cleanup();
    mount({ onStatement: undefined });
    expect(screen.queryByRole('button', { name: 'Statement month…' })).toBeNull();
  });
});

describe('PeriodField statement month', () => {
  it('lists the statements, leaves out a period it does not know, and says how many receipts are on none', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    expect(screen.getByText('Loading the statements…')).toBeTruthy();
    expect(await screen.findByText('1 lines')).toBeTruthy();
    expect(screen.getByText('1 receipt')).toBeTruthy();
    expect(screen.getByText('640 lines')).toBeTruthy();
  });

  it('says so when there are no statements for the bank', async () => {
    api.loadStatementChoices.mockResolvedValue({ months: [], notOnStatement: 0 });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    expect(await screen.findByText(/No Amex statement uploaded yet/)).toBeTruthy();
    expect(screen.getByText('0 receipts')).toBeTruthy();
  });

  it('shows the reason when the list cannot be loaded, or a plain one when it has none', async () => {
    api.loadStatementChoices.mockRejectedValueOnce(new Error('Not allowed'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    expect(await screen.findByText('Not allowed')).toBeTruthy();
    cleanup();
    api.loadStatementChoices.mockRejectedValueOnce(Object.assign(new Error(''), {}));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    expect(await screen.findByText('Couldn’t list the statements.')).toBeTruthy();
  });

  it('switching the bank remembers it, drops a picked statement and asks for the other bank’s list', async () => {
    const { onStatement } = mount({ statement: { issuer: 'amex', month: '2026-11' } });
    await screen.findByText('1 lines');
    fireEvent.click(screen.getByRole('radio', { name: 'Encore' }));
    expect(localStorage.getItem('ccr-statements-bank')).toBe('encore');
    expect(onStatement).toHaveBeenCalledWith(null);
    await waitFor(() => expect(api.loadStatementChoices).toHaveBeenCalledWith('encore'));
  });

  it('opens on the bank last used, and on the picked statement’s bank', async () => {
    localStorage.setItem('ccr-statements-bank', 'encore');
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    await waitFor(() => expect(api.loadStatementChoices).toHaveBeenCalledWith('encore'));
    cleanup();
    api.loadStatementChoices.mockClear();
    mount({ statement: { issuer: 'amex', month: '2026-11' } });
    await waitFor(() => expect(api.loadStatementChoices).toHaveBeenCalledWith('amex'));
  });

  it('still works when the device refuses to remember', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Statement month…' }));
    await screen.findByText('1 lines');
    fireEvent.click(screen.getByRole('radio', { name: 'Encore' }));
    await waitFor(() => expect(api.loadStatementChoices).toHaveBeenCalledWith('encore'));
  });

  it('“Pick a month” unpicks the statement', async () => {
    const { onStatement } = mount({ statement: { issuer: 'amex', month: '2026-11' } });
    await screen.findByText('1 lines');
    fireEvent.click(screen.getByRole('button', { name: 'Pick a month' }));
    expect(onStatement).toHaveBeenCalledWith(null);
  });
});

describe('PeriodField on Waiting for me', () => {
  it('only narrows to a statement, and “All months” goes back', async () => {
    mount({ statementOnly: true });
    expect(screen.getByText('Statement month')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /narrow to a statement/ }));
    await screen.findByText('1 lines');
    fireEvent.click(screen.getByRole('button', { name: 'All months' }));
    expect(screen.getByRole('button', { name: /narrow to a statement/ })).toBeTruthy();
  });
});
