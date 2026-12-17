// @vitest-environment jsdom
// The Upload statement window, step by step with a fake API: a failed read says why (and how many more problems there are), a card the
// server refuses is marked on its own field and its pick dropped, suggested holders start picked, replacing someone's card asks first,
// the bank's summary check is shown, cards nobody holds get an "Assign now" that asks before leaving, and Upload sends what was picked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AmexUploadForm from './AmexUploadForm';
import * as api from './statementsApi';

vi.mock('./statementsApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('./statementsApi')>()), previewUpload: vi.fn(), importUpload: vi.fn() }));
vi.mock('../../../components/shared/calendar/Calendar', () => ({
  MonthPicker: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) =>
    <input id={id} aria-label="Statement month" value={value} onChange={(e) => onChange(e.target.value)} />
}));
const m = vi.mocked(api);

const counts = Object.fromEntries(['missing', 'matched', 'awaiting', 'no_card', 'unassigned', 'before_start', 'no_receipt', 'refunded', 'dismissed'].map((k) => [k, { count: 0, cents: 0 }]));
const preview = (over: Record<string, unknown> = {}) => ({
  preview: true, lines: 10, added: 8, known: 2, charges: 6, chargesCents: 6940, counts: { ...counts, matched: { count: 3, cents: 100 }, missing: { count: 4, cents: 4000 }, no_receipt: { count: 3, cents: 0 } },
  unknownCards: [], unheldCards: [], people: [], check: { linked: 0, created: 0, retired: 0, cardsFound: 0 }, period: { from: '2026-10-30', to: '2026-11-27' }, missingFrom: '2026-10-26',
  statementMonth: '', moved: [], dates: { from: '2026-10-26', to: '2026-11-27' },
  totals: { charges: { count: 6, cents: 6240 }, interest: { count: 1, cents: 700 }, credits: { count: 1, cents: -100 }, payments: { count: 1, cents: -50000 }, total: { count: 9, cents: 0 }, pnl: { count: 8, cents: 6840 } },
  summaryCheck: null, early: { count: 0, from: '', to: '' }, ...over
});
const people = [
  { id: 'u1', name: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', active: true, card: '', encoreCard: '' },
  { id: 'u2', name: 'Jeremy Ford', role: 'manager', location: 'Kent', active: true, card: 'JERE1111', encoreCard: '' }
];
const unknown = { issuer: 'amex', digits: '77777', cardMember: 'NEW PERSON', charges: 2, cents: 5000, first: '2026-11-01', last: '2026-11-05', suggestedUserId: '' };

const draw = (props: Record<string, unknown> = {}) => {
  const onDone = vi.fn();
  const onClose = vi.fn();
  render(<AmexUploadForm onDone={onDone} onClose={onClose} {...props} />);
  return { onDone, onClose };
};
const choose = (name = 'activity.xlsx') => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], name)] } });
};
const submitButton = () => document.querySelector('button[type="submit"]') as HTMLButtonElement;
/** The person picks the statement month (nothing is suggested from the file). */
const pickMonth = (month = '2026-11') => fireEvent.change(screen.getByLabelText('Statement month'), { target: { value: month } });

beforeEach(() => { m.previewUpload.mockResolvedValue(preview() as never); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('reading the file', () => {
  it('says what it holds: lines, how many are new, matched and missing', async () => {
    draw();
    choose();
    expect(await screen.findByText(/uploaded before/)).toBeTruthy();
    expect(screen.getByText(/become Missing receipt for their cardholder/)).toBeTruthy();
    // No month is suggested: the section waits for the person's pick, and Upload with it.
    expect(screen.getByText('What the file holds')).toBeTruthy();
    expect((screen.getByLabelText('Statement month') as HTMLInputElement).value).toBe('');
    expect(submitButton().textContent).toBe('Upload and check');
    expect(submitButton().disabled).toBe(true);
    pickMonth();
    expect(screen.getByText('November 2026 statement')).toBeTruthy();
    expect(submitButton().textContent).toBe('Upload to November');
    expect(submitButton().disabled).toBe(false);
  });

  it('shows the reason a file is refused, and the further problems after the first', async () => {
    m.previewUpload.mockRejectedValue(Object.assign(new Error('Row 3 has no date'), { problems: ['Row 3 has no date', 'Row 9 has no amount', 'Row 12 has no card'], more: 4 }));
    draw();
    choose();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Row 3 has no date');
    expect(alert.textContent).toContain('Row 9 has no amount');
    expect(alert.textContent).toContain('…and 4 more');
    expect(submitButton().disabled).toBe(true);
  });

  it('the Encore tab asks for the Encore file, and changing banks starts over', async () => {
    draw();
    choose();
    await screen.findByText(/uploaded before/);
    fireEvent.click(screen.getByRole('radio', { name: 'Encore' }));
    expect(screen.getByText(/Encore transactions export/)).toBeTruthy();
    expect(screen.queryByText(/uploaded before/)).toBeNull();
    expect(m.previewUpload).toHaveBeenCalledTimes(1);
  });

  it('a whole-statement summary that does not match is said, row by row', async () => {
    m.previewUpload.mockResolvedValue(preview({ summaryCheck: { matches: false, rows: [
      { key: 'charges', label: 'Charges', lines: 6240, bank: 6240, ok: true }, { key: 'interest', label: 'Interest', lines: 700, bank: 800, ok: false }] } }) as never);
    draw();
    choose();
    expect(await screen.findByText('Doesn’t match Amex’s summary')).toBeTruthy();
    expect(screen.getByText('✗')).toBeTruthy();
    expect(screen.getByText('✓')).toBeTruthy();
  });

  it('with no bank summary it shows the file’s own totals, interest only when there is some', async () => {
    m.previewUpload.mockResolvedValue(preview({ totals: { ...preview().totals, interest: { count: 0, cents: 0 } } }) as never);
    draw();
    choose();
    await screen.findByText(/Charges · 6/);
    expect(screen.queryByText(/Interest ·/)).toBeNull();
    expect(screen.getByText(/Card payments · 1/)).toBeTruthy();
  });

  it('counts the lines dated before the statement that stay on it', async () => {
    m.previewUpload.mockResolvedValue(preview({ early: { count: 5, from: '2026-10-26', to: '2026-10-29' } }) as never);
    draw();
    choose();
    expect(await screen.findByText(/5 dated .* stay on this statement/)).toBeTruthy();
  });
});

describe('cards the file names that nobody has set up', () => {
  it('starts with the suggested holder picked and says how many are picked', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [{ ...unknown, suggestedUserId: 'u1' }, { ...unknown, digits: '88888', cardMember: 'OTHER' }], people }) as never);
    draw();
    choose();
    expect(await screen.findByText(/1 of 2 picked/)).toBeTruthy();
    await waitFor(() => expect(m.previewUpload).toHaveBeenCalledTimes(2));
    expect(m.previewUpload.mock.calls[1]![1]).toEqual({ '77777': 'u1' });
  });

  it('a card the server will not set up is marked on its own field and its pick is dropped', async () => {
    m.previewUpload
      .mockResolvedValueOnce(preview({ unknownCards: [{ ...unknown, suggestedUserId: 'u1' }], people }) as never)
      .mockRejectedValueOnce(Object.assign(new Error('Maria already has a card'), { digits: '77777' }))
      .mockResolvedValue(preview({ unknownCards: [{ ...unknown, suggestedUserId: 'u1' }], people }) as never);
    draw();
    choose();
    expect(await screen.findByText('Maria already has a card')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('setting up from the window needs the person to agree when it replaces a card', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [{ ...unknown, suggestedUserId: 'u2' }], people }) as never);
    m.importUpload.mockResolvedValue(preview({ preview: false }) as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { onDone } = draw();
    choose();
    await screen.findByText(/uploaded before/);
    pickMonth();
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(submitButton());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Replace a card?'));
    expect(confirm.mock.calls[0]![0]).toContain('Jeremy Ford\'s card JERE1111 will be deactivated and …77777 set up instead');
    expect(m.importUpload).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(submitButton());
    await waitFor(() => expect(m.importUpload).toHaveBeenCalled());
    expect(m.importUpload.mock.calls[0]![1]).toEqual({ '77777': 'u2' });
    expect(m.importUpload.mock.calls[0]![2]).toEqual(['77777']);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});

describe('uploading', () => {
  it('sends the file, the month and the bank, and hands the answer on', async () => {
    m.importUpload.mockResolvedValue(preview({ preview: false }) as never);
    const { onDone } = draw();
    choose('nov.xlsx');
    await screen.findByText(/uploaded before/);
    pickMonth();
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(submitButton());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [file, picks, replace, issuer, choice] = m.importUpload.mock.calls[0]!;
    expect((file as File).name).toBe('nov.xlsx');
    expect(picks).toEqual({});
    expect(replace).toEqual([]);
    expect(issuer).toBe('amex');
    expect(choice).toEqual({ statementMonth: '2026-11' });
  });

  it('does nothing without a file, and shows why an upload failed so it can be tried again', async () => {
    m.importUpload.mockRejectedValue(new Error('Server busy'));
    draw();
    fireEvent.click(submitButton());
    expect(m.importUpload).not.toHaveBeenCalled();
    choose();
    await screen.findByText(/uploaded before/);
    pickMonth();
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Server busy/);
    await waitFor(() => expect(submitButton().disabled).toBe(false));
  });

  it('an upload that finds a card was set up meanwhile marks that card and drops its pick', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [{ ...unknown, suggestedUserId: 'u1' }], people }) as never);
    m.importUpload.mockRejectedValue(Object.assign(new Error('Card …77777 gained a holder'), { digits: '77777' }));
    draw();
    choose();
    await waitFor(() => expect(m.previewUpload).toHaveBeenCalledTimes(2));
    pickMonth();
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(submitButton());
    expect(await screen.findByText('Card …77777 gained a holder')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('cards nobody holds', () => {
  const unheld = [{ issuer: 'amex', cardId: 'c9', label: 'NOONE5555', cardMember: 'NO ONE', charges: 3, cents: 1200, first: '2026-11-01', last: '2026-11-05' }];

  it('is named, with the charges and money waiting on it', async () => {
    m.previewUpload.mockResolvedValue(preview({ unheldCards: unheld }) as never);
    draw();
    choose();
    expect(await screen.findByText(/on a card nobody holds yet/)).toBeTruthy();
    expect(screen.getByText(/NOONE5555/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Assign NOONE5555 now/ })).toBeNull();
  });

  it('with Manage cards, Assign now asks before it leaves, and then opens Cards on that card', async () => {
    m.previewUpload.mockResolvedValue(preview({ unheldCards: unheld }) as never);
    const onAssignCard = vi.fn();
    const { onClose } = draw({ onAssignCard });
    choose();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const go = await screen.findByRole('button', { name: 'Assign NOONE5555 now' });
    fireEvent.click(go);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Nothing has been saved from this file yet'));
    expect(onAssignCard).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(go);
    expect(onClose).toHaveBeenCalled();
    expect(onAssignCard).toHaveBeenCalledWith({ id: 'c9', label: 'NOONE5555' });
  });

  it('says "2 cards" for several', async () => {
    m.previewUpload.mockResolvedValue(preview({ unheldCards: [...unheld, { ...unheld[0]!, cardId: 'c10', label: 'TWO2222' }] }) as never);
    draw();
    choose();
    expect(await screen.findByText(/on 2 cards nobody holds yet/)).toBeTruthy();
  });
});
