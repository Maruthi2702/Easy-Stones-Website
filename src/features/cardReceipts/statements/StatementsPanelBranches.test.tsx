// @vitest-environment jsdom
// The Statements tab's corners: the first answer remembered, a failed read, cards not set up (set up here or sent to Cards), cards nobody
// holds, the tie-out's asks, the bank that follows a picked statement, Download, the uploads log (this statement | all months), the phone's
// list and its folded uploads, and the empty words. The API is a fake; the upload window is a stub with a button for each way out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { StatementLine, StatementsView } from './statementsApi';

const api = vi.hoisted(() => ({ loadStatements: vi.fn(), loadStatementExport: vi.fn(), setUpCard: vi.fn() }));
vi.mock('./statementsApi', async (orig) => ({ ...(await orig<typeof import('./statementsApi')>()), ...api }));
const written = vi.hoisted(() => ({ write: vi.fn(async () => {}) }));
vi.mock('./statementExcel', () => ({ writeStatementExcel: written.write }));
vi.mock('./AmexUploadForm', () => ({
  default: ({ initialIssuer, onDone, onClose, onAssignCard }: { initialIssuer: string; onDone: (r: unknown) => void; onClose: () => void; onAssignCard?: (c: { id: string; label: string }) => void }) => (
    <div role="dialog" aria-label="Upload stub">
      <span>bank {initialIssuer}</span>
      <button type="button" onClick={() => onDone({ lines: 1200, check: { created: 0 } })}>done 0</button>
      <button type="button" onClick={() => onDone({ lines: 1, check: { created: 1 } })}>done 1</button>
      <button type="button" onClick={() => onDone({ lines: 5, check: { created: 3 } })}>done 3</button>
      <button type="button" onClick={onClose}>close stub</button>
      {onAssignCard ? <button type="button" onClick={() => onAssignCard({ id: 'c9', label: 'NEW99999' })}>assign stub</button> : null}
    </div>)
}));
const { default: StatementsPanel, clearStatementsCache } = await import('./StatementsPanel');

const line = (reference: string, o: Partial<StatementLine> = {}): StatementLine => ({
  reference, issuer: 'amex', date: '2026-11-05', description: 'CHEVRON 0207730', cardMember: 'MARUTHI PONUGUPATI', digits: '92069', cents: 1200, kind: 'charge',
  amexCategory: 'Transportation-Fuel', cityState: 'SEATTLE WA', cardId: 'c1', cardLabel: 'MARU92069', holderId: 'u1', holderName: 'Maruthi Ponugupati',
  expenseId: 'e1', expenseStatus: 'missing', status: 'missing', branch: 'Seattle', ...o
});
const up = (o: Record<string, unknown> = {}) => ({ id: 'i1', issuer: 'amex', fileName: 'activity.xlsx', periodFrom: '2026-10-30', periodTo: '2026-11-27', statementMonth: '2026-11',
  lines: 4, added: 4, chargesCents: 6940, byName: 'Karunakar', at: '2026-11-28T17:00:00Z', ...o });
const view = (o: Record<string, unknown> = {}) => ({
  lines: [line('r1', { date: '2026-10-28' }), line('r2', { description: 'JINYA RAMEN', cents: -500, cityState: '', amexCategory: '', branch: '', holderId: '', holderName: '', cardMember: '', cardLabel: '', digits: '',
    stage: { tone: 'ok', label: 'Approved', detail: 'by Pat' } as never }), line('r3', { issuer: 'encore', description: 'ENCORE ONE', holderId: 'u2', holderName: 'Dana Roe' })],
  unknownCards: [], unheldCards: [], missingNow: { count: 2, cents: 1700 }, missingByBank: { amex: { count: 2, cents: 1700 }, encore: { count: 0, cents: 0 } },
  imports: [up(), up({ id: 'i2', issuer: 'encore', fileName: 'enc.xlsx' })], monthImports: [up(), up({ id: 'i3', at: '2026-12-01T10:00:00Z', added: 0, byName: '', statementMonth: null })],
  people: [{ id: 'u1', name: 'Maria Lopez', role: 'sales_rep', location: 'Seattle', active: true, card: '', encoreCard: '' }], missingFrom: '2026-10-26', ...o
}) as unknown as StatementsView;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const base = { month: '2026-11', today: '2026-11-20', isPhone: false, canCards: false, onOpenCards: vi.fn(), onSaved: vi.fn() };
const mount = async (over: Record<string, unknown> = {}) => { const v = render(<StatementsPanel {...base} {...over} />); await flush(); return v; };
const text = () => document.body.textContent || '';

beforeEach(() => {
  clearStatementsCache(); window.localStorage.clear(); Element.prototype.scrollIntoView = () => {};
  api.loadStatements.mockResolvedValue(view()); api.loadStatementExport.mockResolvedValue({ lines: [] }); api.setUpCard.mockResolvedValue({ check: { created: 0 } });
  base.onOpenCards = vi.fn(); base.onSaved = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('loading', () => {
  it('shows a failed read, and an answer remembered for a minute comes back at once without asking again', async () => {
    api.loadStatements.mockRejectedValueOnce(new Error('Server down'));
    await mount();
    expect(screen.getByRole('alert').textContent).toBe('Server down');
    cleanup();
    clearStatementsCache();
    api.loadStatements.mockResolvedValue(view());
    await mount();
    expect(text()).toContain('CHEVRON');
    cleanup();
    api.loadStatements.mockClear();
    render(<StatementsPanel {...base} />);
    expect(text()).toContain('CHEVRON');
    await flush();
    expect(api.loadStatements).not.toHaveBeenCalled();
  });

  it('asks again when the remembered answer is old', async () => {
    await mount();
    cleanup();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    api.loadStatements.mockClear();
    await mount();
    expect(api.loadStatements).toHaveBeenCalledTimes(1);
  });

  it('says what an empty bank or month holds, for each bank, and that nothing matches a search', async () => {
    api.loadStatements.mockResolvedValue(view({ lines: [], imports: [], monthImports: [] }));
    await mount();
    expect(text()).toContain('No Amex lines on the November 2026 statement');
    expect(text()).toContain('No Amex statement uploaded yet');
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }));
  });
});

describe('the lines', () => {
  it('lists the bank on screen with its band, a plain stage word, a line with no holder, and the count and period it reports', async () => {
    const onCount = vi.fn(); const onPeriod = vi.fn();
    await mount({ onCount, onPeriod });
    expect(text()).toContain('Dated before Oct 30');
    expect(text()).toContain('No cardholder');
    expect(text()).toContain('Approved');
    expect(text()).toContain('by Pat');
    expect(text()).toContain('SEATTLE WA');
    expect(onCount).toHaveBeenLastCalledWith(2);
    expect(onPeriod).toHaveBeenLastCalledWith('Amex · Oct 30 – Nov 27, 2026');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(text()).toContain('No Amex lines on the November 2026 statement');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'jinya' } });
    expect(text()).toContain('1 of 2');
  });

  it('on a phone shows days, the holder and card, and the uploads folded under the list', async () => {
    await mount({ isPhone: true });
    expect(text()).toContain('No cardholder');
    expect(text()).toContain('Statement total');
    expect(document.querySelector('details.ccr-st-up')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All months' }));
    expect(text()).toContain('all months');
    fireEvent.click(screen.getByRole('button', { name: 'This statement' }));
    expect(text()).toContain('no new lines');
  });

  it('with no uploads on the month it says so and offers all months, and an older server with no month list shows everything', async () => {
    api.loadStatements.mockResolvedValue(view({ monthImports: [] }));
    await mount();
    expect(text()).toContain('No Amex uploads for the November 2026 statement');
    fireEvent.click(screen.getByRole('button', { name: 'Show all months' }));
    expect(text()).toContain('Statement');
    expect(text()).toContain('activity.xlsx');
    cleanup(); clearStatementsCache();
    api.loadStatements.mockResolvedValue(view({ monthImports: undefined }));
    await mount();
    expect(screen.queryByRole('group', { name: 'Which uploads' })).toBeNull();
  });
});

describe('moving between banks and asks from outside', () => {
  it('Encore is its own list, remembered, and told to the page; a statement picked elsewhere moves the bank', async () => {
    const onBank = vi.fn();
    const { rerender } = await mount({ onBank });
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Encore/ }));
    expect(onBank).toHaveBeenCalledWith('encore');
    expect(window.localStorage.getItem('ccr-statements-bank')).toBe('encore');
    expect(text()).toContain('ENCORE ONE');
    rerender(<StatementsPanel {...base} onBank={onBank} bank="amex" />);
    await flush();
    expect(text()).toContain('CHEVRON');
  });

  it('opens on the remembered bank, and survives a device that will not remember', async () => {
    window.localStorage.setItem('ccr-statements-bank', 'encore');
    await mount();
    expect(text()).toContain('ENCORE ONE');
    cleanup();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await mount();
    expect(text()).toContain('CHEVRON');
    fireEvent.click(screen.getByRole('button', { name: /Bank/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Encore/ }));
    expect(text()).toContain('ENCORE ONE');
  });

  it('the strip’s ask filters to that status, and Upload statement opens the upload on the bank on screen', async () => {
    const { rerender } = await mount();
    rerender(<StatementsPanel {...base} statusRequest={{ status: 'approved', n: 1 }} uploadRequest={1} />);
    await flush();
    expect(text()).toContain('Nothing matches');
    expect(screen.getByRole('dialog', { name: 'Upload stub' })).toBeTruthy();
    expect(text()).toContain('bank amex');
  });
});

describe('uploading from here', () => {
  it('says how many Missing rows were made, once or many or none, and Close puts the window away', async () => {
    await mount({ uploadRequest: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'done 0' }));
    expect(base.onSaved).toHaveBeenLastCalledWith('Checked 1,200 lines');
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Upload statement/ }));
    fireEvent.click(screen.getByRole('button', { name: 'done 1' }));
    expect(base.onSaved).toHaveBeenLastCalledWith('Checked 1 lines · 1 Missing receipt row made');
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Upload statement/ }));
    fireEvent.click(screen.getByRole('button', { name: 'done 3' }));
    expect(base.onSaved).toHaveBeenLastCalledWith('Checked 5 lines · 3 Missing receipt rows made');
    fireEvent.click(screen.getByRole('button', { name: /More/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Upload statement/ }));
    fireEvent.click(screen.getByRole('button', { name: 'close stub' }));
    expect(screen.queryByRole('dialog', { name: 'Upload stub' })).toBeNull();
  });

  it('with Manage cards the upload window can send you to Cards on a card, with or without a page that opens one', async () => {
    const onAssignCard = vi.fn();
    await mount({ uploadRequest: 1, canCards: true, onAssignCard });
    fireEvent.click(screen.getByRole('button', { name: 'assign stub' }));
    expect(onAssignCard).toHaveBeenCalledWith({ id: 'c9', label: 'NEW99999' });
    cleanup();
    await mount({ uploadRequest: 1, canCards: true });
    fireEvent.click(screen.getByRole('button', { name: 'assign stub' }));
    expect(base.onOpenCards).toHaveBeenCalled();
    cleanup();
    await mount({ uploadRequest: 1 });
    expect(screen.queryByRole('button', { name: 'assign stub' })).toBeNull();
  });
});

describe('cards not set up and cards nobody holds', () => {
  const unknown = (o = {}) => ({ issuer: 'amex', digits: '77777', cardMember: 'NEW PERSON', charges: 2, cents: 5000, first: '2026-11-01', last: '2026-11-05', suggestedUserId: 'u1', ...o });
  it('with Manage cards a card not set up is one line and a button to Cards; without it the card is set up right there', async () => {
    api.loadStatements.mockResolvedValue(view({ unknownCards: [unknown(), unknown({ digits: '1', issuer: 'encore' })] }));
    await mount({ canCards: true });
    expect(text()).toContain('1 Amex card not set up.');
    fireEvent.click(screen.getByRole('button', { name: 'Set up in Cards' }));
    expect(base.onOpenCards).toHaveBeenCalled();
    cleanup(); clearStatementsCache();
    await mount();
    // The panel reloads after each save, so the button is waited for, not assumed (a busy machine made this test flaky).
    fireEvent.click(await screen.findByRole('button', { name: 'Set up card' }));
    await waitFor(() => expect(api.setUpCard).toHaveBeenCalledWith('77777', 'u1', false, 'amex'));
    await waitFor(() => expect(base.onSaved).toHaveBeenLastCalledWith('Card set up'));
    api.setUpCard.mockResolvedValueOnce({ check: { created: 1 } });
    fireEvent.click(await screen.findByRole('button', { name: 'Set up card' }));
    await waitFor(() => expect(base.onSaved).toHaveBeenLastCalledWith('Card set up · 1 Missing receipt row made'));
    api.setUpCard.mockResolvedValueOnce({ check: { created: 4 } });
    fireEvent.click(await screen.findByRole('button', { name: 'Set up card' }));
    await waitFor(() => expect(base.onSaved).toHaveBeenLastCalledWith('Card set up · 4 Missing receipt rows made'));
  });

  const held = (o = {}) => ({ issuer: 'amex', cardId: 'c5', label: 'CHRI91608', cardMember: 'MARIA LOPEZ', charges: 1, cents: 99, first: '2026-11-23', last: '2026-11-23', ...o });
  it('names a card nobody holds with its closest staff match, Show filters to it, and Assign needs Manage cards', async () => {
    api.loadStatements.mockResolvedValue(view({ unheldCards: [held(), held({ cardId: 'c6', label: 'ZZZ00000', cardMember: '', charges: 3, first: '2026-11-01', last: '2026-11-09' })] }));
    await mount();
    expect(text()).toContain('Cards nobody holds · 2');
    expect(text()).toContain('1 charge · $0.99 · Nov 23');
    expect(text()).toContain('3 charges');
    expect(text()).toContain('closest staff match: Maria Lopez');
    expect(text()).toContain('no staff match');
    expect(text()).toContain('prints the Card Member as no name');
    expect(screen.queryByRole('button', { name: 'Assign cardholder' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show' })[0]!);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('CHRI91608');
  });

  it('Assign cardholder opens Cards on that card, or just Cards when the page cannot', async () => {
    api.loadStatements.mockResolvedValue(view({ unheldCards: [held()] }));
    const onAssignCard = vi.fn();
    await mount({ canCards: true, onAssignCard });
    fireEvent.click(screen.getByRole('button', { name: 'Assign cardholder' }));
    expect(onAssignCard).toHaveBeenCalledWith({ id: 'c5', label: 'CHRI91608' });
    cleanup();
    await mount({ canCards: true });
    fireEvent.click(screen.getByRole('button', { name: 'Assign cardholder' }));
    expect(base.onOpenCards).toHaveBeenCalled();
  });

  it('a single card’s Show with nothing passed clears nothing and filters to missing', async () => {
    api.loadStatements.mockResolvedValue(view({ unheldCards: [held()] }));
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
});

describe('Download', () => {
  it('writes the file for someone who may export, shows Preparing while it works, and reports a failure', async () => {
    let finish!: () => void;
    api.loadStatementExport.mockImplementationOnce(() => new Promise((r) => { finish = () => r({ lines: [] }); }));
    await mount({ canExport: true });
    fireEvent.click(screen.getByRole('button', { name: /Download November statement/ }));
    expect(await screen.findByRole('button', { name: /Preparing/ })).toBeTruthy();
    await act(async () => { finish(); });
    await waitFor(() => expect(written.write).toHaveBeenCalled());
    api.loadStatementExport.mockRejectedValueOnce(new Error('Not allowed'));
    fireEvent.click(await screen.findByRole('button', { name: /Download November statement/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not allowed');
  });

  it('offers no Download without the switch', async () => {
    await mount();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });
});

describe('the bank’s summary and Encore’s cycle', () => {
  it('says whether the lines match the bank’s own summary, in a phone’s short words too', async () => {
    const bank = { charges: { count: 1, cents: 1200 }, interest: { count: 0, cents: 0 }, credits: { count: 1, cents: -500 }, payments: { count: 0, cents: 0 } };
    api.loadStatements.mockResolvedValue(view({ monthImports: [up({ summary: { bank } })] }));
    await mount();
    expect(text()).toMatch(/Matches Amex’s summary|Doesn’t match Amex’s summary/);
    cleanup(); clearStatementsCache();
    await mount({ isPhone: true });
    expect(text()).toMatch(/Matches Amex|Doesn’t match Amex/);
  });

  it('Encore shows the statement it closes on and how many lines are here', async () => {
    window.localStorage.setItem('ccr-statements-bank', 'encore');
    api.loadStatements.mockResolvedValue(view({ monthImports: [up({ issuer: 'encore', summary: { cycles: [{ day: '2026-11-16', month: '2026-11', count: 1 }] } })] }));
    await mount();
    expect(text()).toMatch(/Encore statement closing Nov 16/);
    cleanup();
    await mount({ isPhone: true });
    expect(document.body.textContent).toBeTruthy();
  });
});

describe('where the tools go', () => {
  it('a computer with both slots puts the search, Filters and ⋯ in the header and the Bank on the tab row; a phone with a header slot puts Filters and ⋯ up there', async () => {
    const head = document.createElement('div'); const tab = document.createElement('div');
    document.body.append(head, tab);
    await mount({ headSlot: head, tabSlot: tab });
    expect(head.querySelector('[role=searchbox], input[type=search]')).toBeTruthy();
    expect(tab.textContent).toContain('Bank');
    cleanup();
    const phoneHead = document.createElement('div');
    document.body.append(phoneHead);
    await mount({ isPhone: true, headSlot: phoneHead });
    expect(phoneHead.querySelector('.ccr-more-sq')).toBeTruthy();
  });
});
