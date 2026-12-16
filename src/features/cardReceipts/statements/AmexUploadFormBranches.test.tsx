// @vitest-environment jsdom
// The Upload statement window's corners: a card refused while reading or uploading, a late answer, lines already on other months
// (one month or several, move / keep / use), Encore's statements (each line on its own or all on one), replacing an Encore card,
// every line of "what the file holds", and the month field that can't be emptied. The API is a fake; the month calendar is a plain box.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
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
  preview: true, lines: 10, added: 8, known: 0, charges: 6, chargesCents: 6940, counts: { ...counts }, unknownCards: [], unheldCards: [], people: [],
  check: { linked: 0, created: 0, retired: 0, cardsFound: 0 }, period: null, missingFrom: '2026-10-26', statementMonth: '2026-11', defaultMonth: '2026-11', elsewhere: [],
  totals: { charges: { count: 6, cents: 6240 }, interest: { count: 0, cents: 0 }, credits: { count: 1, cents: -100 }, payments: { count: 1, cents: -50000 }, total: { count: 9, cents: 0 }, pnl: { count: 8, cents: 6840 } },
  summaryCheck: null, early: { count: 0, from: '', to: '' }, ...over
});
const unknown = (digits: string, over = {}) => ({ issuer: 'amex', digits, cardMember: `PERSON ${digits}`, charges: 1, cents: 100, first: '2026-11-01', last: '2026-11-05', suggestedUserId: '', ...over });
const people = [
  { id: 'u1', name: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', active: true, card: '', encoreCard: 'MARI2222' },
  { id: 'u2', name: 'Jeremy Ford', role: 'manager', location: 'Kent', active: true, card: 'JERE1111', encoreCard: '' }
];
const draw = (props: Record<string, unknown> = {}) => { const onDone = vi.fn(); const onClose = vi.fn(); render(<AmexUploadForm onDone={onDone} onClose={onClose} {...props} />); return { onDone, onClose }; };
const choose = (name = 'activity.xlsx') => fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], name)] } });
const submit = () => document.querySelector('button[type="submit"]') as HTMLButtonElement;
const btn = (label: RegExp | string) => screen.getByRole('button', { name: label });

beforeEach(() => { m.previewUpload.mockResolvedValue(preview() as never); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('reading', () => {
  it('a card refused while reading is marked on its own field, and picking the file again with nothing chosen changes nothing', async () => {
    m.previewUpload.mockResolvedValueOnce(preview({ unknownCards: [unknown('77777')], people }) as never)
      .mockRejectedValueOnce(Object.assign(new Error('Maria already has a card'), { digits: '77777' }))
      .mockResolvedValue(preview({ unknownCards: [unknown('77777')], people }) as never);
    draw();
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [] } });
    expect(m.previewUpload).not.toHaveBeenCalled();
    choose();
    await screen.findByText(/Cards not set up · 1/);
    fireEvent.click(document.getElementById('ccr-st-card-77777') as HTMLElement);
    fireEvent.click(await screen.findByRole('option', { name: /Maria Lopez/ }));
    expect(await screen.findByText('Maria already has a card')).toBeTruthy();
  });

  it('only the newest answer counts when the file is changed quickly', async () => {
    let slow!: (v: unknown) => void;
    m.previewUpload.mockImplementationOnce(() => new Promise((r) => { slow = r as (v: unknown) => void; })).mockResolvedValueOnce(preview({ lines: 99 }) as never);
    draw();
    choose('one.xlsx');
    choose('two.xlsx');
    expect(await screen.findByText('99')).toBeTruthy();
    await act(async () => { slow(preview({ lines: 5 })); });
    expect(screen.queryByText('5')).toBeNull();
  });

  it('a late failure of an older read is ignored too', async () => {
    let bad!: (e: Error) => void;
    m.previewUpload.mockImplementationOnce(() => new Promise((_r, j) => { bad = j; })).mockResolvedValueOnce(preview({ lines: 42 }) as never);
    draw();
    choose('one.xlsx');
    choose('two.xlsx');
    expect(await screen.findByText('42')).toBeTruthy();
    await act(async () => { bad(new Error('Old failure')); });
    expect(screen.queryByText('Old failure')).toBeNull();
  });

  it('keeps Upload locked while reading and without a month, and ignores an emptied month field', async () => {
    m.previewUpload.mockResolvedValue(preview({ statementMonth: '', defaultMonth: '' }) as never);
    draw();
    expect(submit().disabled).toBe(true);
    choose();
    await screen.findByText('What the file holds');
    expect(submit().textContent).toBe('Upload and check');
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Statement month'), { target: { value: '' } });
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Statement month'), { target: { value: '2026-10' } });
    await waitFor(() => expect(m.previewUpload.mock.calls.at(-1)![4]).toMatchObject({ statementMonth: '2026-10' }));
  });
});

describe('what the file holds', () => {
  it('names every kind of line it has', async () => {
    m.previewUpload.mockResolvedValue(preview({
      known: 3, period: { from: '2026-10-30', to: '2026-11-27' }, early: { count: 2, from: '2026-10-26', to: '2026-10-29' },
      counts: { ...counts, before_start: { count: 4, cents: 1 }, refunded: { count: 1, cents: 1 }, awaiting: { count: 2, cents: 1 }, no_card: { count: 5, cents: 1 } },
      unheldCards: [{ issuer: 'amex', cardId: 'c1', label: 'AAA11111', cardMember: 'A', charges: 2, cents: 500, first: '', last: '' }, { issuer: 'amex', cardId: 'c2', label: 'BBB22222', cardMember: 'B', charges: 1, cents: 100, first: '', last: '' }],
      totals: { charges: { count: 6, cents: 6240 }, interest: { count: 2, cents: 700 }, credits: { count: 1, cents: -100 }, payments: { count: 1, cents: -50000 }, total: { count: 9, cents: 0 }, pnl: { count: 8, cents: 6840 } }
    }) as never);
    draw();
    choose();
    expect(await screen.findByText(/3 uploaded before/)).toBeTruthy();
    expect(document.body.textContent).toMatch(/4 are before 10-26-2026: listed, no receipt asked for/);
    expect(screen.getByText(/2 dated Oct 26 – 29 stay on this statement/)).toBeTruthy();
    expect(screen.getByText(/refunded or waiting for Accounting/)).toBeTruthy();
    expect(screen.getByText(/on cards not set up yet/)).toBeTruthy();
    expect(screen.getByText(/on 2 cards nobody holds yet/)).toBeTruthy();
    expect(screen.getByText(/Interest · 2/)).toBeTruthy();
  });
});

describe('lines already on other months', () => {
  const away = (xs: { month: string; count: number }[], over = {}) => preview({ elsewhere: xs, defaultMonth: '2026-12', statementMonth: '2026-12', ...over }) as never;

  it('all of them on one month: Use that month, or Move all, and nothing is Left where it is', async () => {
    m.previewUpload.mockResolvedValue(away([{ month: '2026-11', count: 10 }]));
    draw();
    choose();
    expect(await screen.findByText(/Its last day says December 2026/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Leave them where they are' })).toBeNull();
    expect(submit().disabled).toBe(true);
    fireEvent.click(btn(/Move all 10 lines to December/));
    expect(screen.getByText(/Moving takes them off November’s statement and its download/)).toBeTruthy();
    expect(submit().disabled).toBe(false);
  });

  it('some of them: Leave them says only the others go on the month, and several months have no Use button', async () => {
    m.previewUpload.mockResolvedValue(away([{ month: '2026-10', count: 1 }, { month: '2026-11', count: 3 }]));
    draw();
    choose();
    await screen.findByRole('button', { name: /Move the 4 lines to December/ });
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    fireEvent.click(btn(/Move the 4 lines to December/));
    expect(screen.getByText(/off those statements and their download/)).toBeTruthy();
    fireEvent.click(btn('Leave them where they are'));
    expect(screen.getByText('Only the other 6 go on December.')).toBeTruthy();
    expect(submit().disabled).toBe(false);
  });

  it('one line is singular, and sends the choice with the upload', async () => {
    m.previewUpload.mockResolvedValue(away([{ month: '2026-11', count: 1 }]));
    m.importUpload.mockResolvedValue({ ok: true } as never);
    const { onDone } = draw();
    choose();
    fireEvent.click(await screen.findByRole('button', { name: /Move the 1 line to December/ }));
    fireEvent.click(submit());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(m.importUpload.mock.calls[0]![4]).toMatchObject({ statementMonth: '2026-12', elsewhere: 'move', byCycle: null });
  });
});

describe('Encore’s statements', () => {
  const several = { cycles: [{ day: '2026-10-16', month: '2026-10', count: 2 }, { day: '2026-11-16', month: '2026-11', count: 3 }], mismatch: 2, unknown: 1 };
  it('puts each line on its own by default, says so on the move button, and the other choice puts them all on the month', async () => {
    m.previewUpload.mockResolvedValue(preview({ cycle: several, byCycle: true, elsewhere: [{ month: '2026-10', count: 2 }] }) as never);
    draw({ initialIssuer: 'encore' });
    choose();
    expect(await screen.findByText(/This file holds 2 Encore statements/)).toBeTruthy();
    expect(screen.getByText(/1 line doesn’t say and goes on the month picked/)).toBeTruthy();
    expect(btn('Put each line on its own statement').getAttribute('aria-pressed')).toBe('true');
    expect(btn(/Move the 2 lines to their own statements/)).toBeTruthy();
    expect(submit().textContent).toBe('Upload to October and November');
    fireEvent.click(btn(/Put them all on November/));
    await waitFor(() => expect(m.previewUpload.mock.calls.at(-1)![4]).toMatchObject({ byCycle: false }));
    expect(btn(/Put them all on November/).getAttribute('aria-pressed')).toBe('true');
  });

  it('a card replaced on Encore reads the Encore card, and declining the question stops the upload', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [unknown('8842', { issuer: 'encore', suggestedUserId: 'u1' })], people }) as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    draw({ initialIssuer: 'encore' });
    choose();
    await screen.findByText(/1 of 1 picked/);
    fireEvent.click(submit());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0]![0]).toMatch(/Replace a card\? Maria Lopez's card MARI2222 will be deactivated and …8842 set up instead/);
    expect(m.importUpload).not.toHaveBeenCalled();
  });

  it('several replaced cards are counted in the question', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [unknown('1'), unknown('2')], people }) as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    draw();
    choose();
    await screen.findByText(/Cards not set up · 2/);
    for (const d of ['1', '2']) { fireEvent.click(document.getElementById(`ccr-st-card-${d}`) as HTMLElement); fireEvent.click(await screen.findByRole('option', { name: /Jeremy Ford/ })); }
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0]![0]).toMatch(/Replace 2 cards\?/);
  });
});

describe('uploading', () => {
  it('a refusal without a card shows its words and lets the person try again, and the bank cannot change while saving', async () => {
    m.importUpload.mockRejectedValueOnce(new Error('Month is locked'));
    draw();
    choose();
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    expect(await screen.findByText('Month is locked')).toBeTruthy();
    expect(submit().disabled).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Amex' }));
    expect(m.previewUpload).toHaveBeenCalledTimes(1);
  });

  it('with no file or no preview, Upload does nothing', async () => {
    draw();
    fireEvent.submit(submit().closest('form') ?? document.body);
    expect(m.importUpload).not.toHaveBeenCalled();
  });
});
