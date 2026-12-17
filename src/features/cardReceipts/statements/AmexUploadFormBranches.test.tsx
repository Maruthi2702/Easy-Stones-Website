// @vitest-environment jsdom
// The Upload statement window's corners: a card refused while reading or uploading, a late answer, the month the person must pick
// (nothing is suggested, nothing is asked about lines on other months or Encore's statements), replacing an Encore card, every line
// of "what the file holds", and the month field that can't be emptied. The API is a fake; the month calendar is a plain box.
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
  check: { linked: 0, created: 0, retired: 0, cardsFound: 0 }, period: null, missingFrom: '2026-10-26', statementMonth: '', moved: [], dates: { from: '', to: '' },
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
const pickMonth = (month = '2026-11') => fireEvent.change(screen.getByLabelText('Statement month'), { target: { value: month } });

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

  it('keeps Upload locked while reading and without a month, ignores an emptied month field, and does not read the file again for a month', async () => {
    draw();
    expect(submit().disabled).toBe(true);
    choose();
    await screen.findByText('What the file holds');
    expect(submit().textContent).toBe('Upload and check');
    expect(submit().disabled).toBe(true);
    expect(document.body.textContent).toContain('Pick the statement month to upload.');
    fireEvent.change(screen.getByLabelText('Statement month'), { target: { value: '' } });
    expect(submit().disabled).toBe(true);
    pickMonth('2026-10');
    expect(submit().textContent).toBe('Upload to October');
    expect(submit().disabled).toBe(false);
    expect(m.previewUpload).toHaveBeenCalledTimes(1);
    expect(m.previewUpload.mock.calls[0]!.length).toBe(4);
  });

  it('keeps the month through another file of the same week, and starts over on another bank', async () => {
    draw();
    choose('one.xlsx');
    await screen.findByText('What the file holds');
    pickMonth('2026-11');
    choose('two.xlsx');
    await waitFor(() => expect(m.previewUpload).toHaveBeenCalledTimes(2));
    expect((screen.getByLabelText('Statement month') as HTMLInputElement).value).toBe('2026-11');
    fireEvent.click(screen.getByRole('radio', { name: 'Encore' }));
    expect((screen.getByLabelText('Statement month') as HTMLInputElement).value).toBe('');
  });

  it('says the days the file’s lines are dated, once, under the month — nothing more about it', async () => {
    m.previewUpload.mockResolvedValue(preview({ dates: { from: '2026-10-26', to: '2026-11-27' } }) as never);
    draw();
    expect(document.querySelector('.ccr-st-hint')).toBeNull();
    choose();
    await waitFor(() => expect(document.querySelector('.ccr-st-hint')?.textContent).toMatch(/^The file’s lines are dated .*Oct.*Nov/));
    expect(document.querySelectorAll('.ccr-st-hint')).toHaveLength(1);
  });
});

describe('the month against the bank’s rough dates', () => {
  it('says nothing while the lines fit the month, and a quiet word — never a block — when they sit a month away', async () => {
    m.previewUpload.mockResolvedValue(preview({ dates: { from: '2026-10-26', to: '2026-11-27' } }) as never);
    m.importUpload.mockResolvedValue({ ok: true } as never);
    const { onDone } = draw();
    choose();
    await screen.findByText('What the file holds');
    pickMonth('2026-11');
    expect(document.querySelector('.ccr-st-hint .is-off')).toBeNull();
    pickMonth('2026-12');
    expect(document.querySelector('.ccr-st-hint .is-off')?.textContent).toBe('Amex’s December 2026 statement usually runs about Nov 28 – Dec 27. These lines look like November 2026’s.');
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(m.importUpload.mock.calls[0]![4]).toEqual({ statementMonth: '2026-12' });
  });

  it('Encore: November is Nov 14 – Dec 14, so a file of those dates fits November and not December', async () => {
    m.previewUpload.mockResolvedValue(preview({ dates: { from: '2026-11-15', to: '2026-12-13' } }) as never);
    draw({ initialIssuer: 'encore' });
    choose();
    await screen.findByText('What the file holds');
    pickMonth('2026-11');
    expect(document.querySelector('.ccr-st-hint .is-off')).toBeNull();
    pickMonth('2026-12');
    expect(document.querySelector('.ccr-st-hint .is-off')?.textContent).toContain('Encore’s December 2026 statement usually runs about Dec 14 – Jan 14. These lines look like November 2026’s.');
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

describe('no questions about the month', () => {
  it('lines on other months or Encore’s own statements (an older server may still say so) ask nothing: pick the month and upload', async () => {
    m.previewUpload.mockResolvedValue(preview({
      moved: [{ month: '2026-11', count: 10 }], elsewhere: [{ month: '2026-11', count: 10 }],
      cycle: { cycles: [{ day: '2026-10-16', month: '2026-10', count: 2 }, { day: '2026-11-16', month: '2026-11', count: 3 }], mismatch: 2, unknown: 1 }, byCycle: true
    }) as never);
    m.importUpload.mockResolvedValue({ ok: true } as never);
    const { onDone } = draw({ initialIssuer: 'encore' });
    choose();
    await screen.findByText('What the file holds');
    pickMonth('2026-12');
    expect(document.body.textContent).not.toMatch(/of these lines are on|Move all|Move the|Leave them|This file holds|Put each line|Put them all|Use November/);
    expect(document.querySelector('.ccr-st-cycle, .ccr-st-conflict')).toBeNull();
    expect(submit().textContent).toBe('Upload to December');
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(m.importUpload.mock.calls[0]![4]).toEqual({ statementMonth: '2026-12' });
  });
});

describe('Encore’s cards', () => {
  it('a card replaced on Encore reads the Encore card, and declining the question stops the upload', async () => {
    m.previewUpload.mockResolvedValue(preview({ unknownCards: [unknown('8842', { issuer: 'encore', suggestedUserId: 'u1' })], people }) as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    draw({ initialIssuer: 'encore' });
    choose();
    await screen.findByText(/1 of 1 picked/);
    pickMonth();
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
    pickMonth();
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
    await screen.findByText('What the file holds');
    pickMonth();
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
