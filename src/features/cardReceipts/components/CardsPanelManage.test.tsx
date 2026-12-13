// @vitest-environment jsdom
// The Cards tab with Manage cards: add, edit (assign a holder), deactivate / reactivate, delete; the search and the Filters panel;
// the numbers the page header shows; cards the statements name that nobody has set up; the phone's stacked layout; and the answers kept
// between visits to the tab.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CardsPanel, { clearCardsCache } from './CardsPanel';
import * as api from '../cardReceiptsApi';
import * as statementsApi from '../statements/statementsApi';

vi.mock('../cardReceiptsApi', () => ({ listCards: vi.fn(), addCard: vi.fn(), editCard: vi.fn(), deleteCard: vi.fn() }));
vi.mock('../statements/statementsApi', () => ({ loadStatements: vi.fn(), setUpCard: vi.fn() }));
const m = vi.mocked(api);
const st = vi.mocked(statementsApi);

const card = (id: string, label: string, over: Record<string, unknown> = {}) => ({ _id: id, userId: 'u1', label, issuer: 'amex', lastDigits: '92001', active: true, amexName: '', location: '', ...over });
const people = [
  { id: 'u1', name: 'Abhinav Meduri', role: 'sales_rep', location: 'Atlanta', active: true },
  { id: 'u2', name: 'Surya Somepalli', role: 'sales_rep', location: 'Seattle', active: true },
  { id: 'u3', name: 'Gone Person', role: 'manager', location: 'Kent', active: false }
];
const list = () => ({
  cards: [
    card('c1', 'ABHI92001'),
    card('c2', 'ABHI9902', { issuer: 'encore', lastDigits: '9902' }),
    card('c3', 'SURY93001', { userId: 'u2', lastDigits: '93001', statementName: 'SURYA S' }),
    card('c4', 'OLD11111', { userId: 'u3', active: false, lastDigits: '11111' }),
    card('c5', 'NOONE5555', { userId: '', lastDigits: '5555', location: 'Kent' })
  ],
  people
});
const setPhone = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
};

beforeEach(() => { clearCardsCache(); setPhone(false); m.listCards.mockResolvedValue(list() as never); st.loadStatements.mockResolvedValue({ unknownCards: [], people: [] } as never); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

const menu = async (label: string, item: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for card ${label}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

describe('Cards with Manage cards', () => {
  it('opens on Active cards and shows who has no holder, in the tab’s own bar', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    expect(await screen.findByText('Abhinav Meduri')).toBeTruthy();
    expect(screen.queryByText('OLD11111')).toBeNull();
    expect(screen.getByText('Not assigned yet')).toBeTruthy();
    expect(screen.getByText('1 not assigned yet')).toBeTruthy();
  });

  it('tells the page header the numbers', async () => {
    const onSummary = vi.fn();
    render(<CardsPanel canManage onSaved={() => {}} onSummary={onSummary} />);
    await waitFor(() => expect(onSummary).toHaveBeenLastCalledWith({ total: 5, active: 4, unassigned: 1 }));
  });

  it('puts its tools in the page header when it is given one', async () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    render(<CardsPanel canManage onSaved={() => {}} headSlot={slot} />);
    await screen.findByText('Abhinav Meduri');
    expect(within(slot).getByRole('button', { name: /Add card/ })).toBeTruthy();
    slot.remove();
  });

  it('the not-assigned shortcut shows just those', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    fireEvent.click(await screen.findByText('1 not assigned yet'));
    await waitFor(() => expect(screen.queryByText('Abhinav Meduri')).toBeNull());
    expect(screen.getByText('NOONE5555')).toBeTruthy();
  });

  it('search narrows the list, counts what is left and says when nothing matches', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    const box = screen.getByPlaceholderText('Search name, card ID, last digits');
    fireEvent.change(box, { target: { value: 'surya' } });
    await waitFor(() => expect(screen.queryByText('Abhinav Meduri')).toBeNull());
    expect(screen.getByText('1 of 5')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(await screen.findByText('Nothing matches')).toBeTruthy();
  });

  it('shows the statement’s name for a card that has no typed one', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    expect(await screen.findByText(/SURYA S/)).toBeTruthy();
  });

  it('says so when there are no cards at all', async () => {
    m.listCards.mockResolvedValue({ cards: [], people: [] } as never);
    render(<CardsPanel canManage onSaved={() => {}} />);
    expect(await screen.findByText('No company cards yet')).toBeTruthy();
  });

  it('shows why the list could not be loaded', async () => {
    m.listCards.mockRejectedValue(new Error('Cards are down'));
    render(<CardsPanel canManage onSaved={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Cards are down/);
  });

  it('without Manage cards there is no Add card and no row menu', async () => {
    render(<CardsPanel canManage={false} onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    expect(screen.queryByRole('button', { name: /Add card/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for card/ })).toBeNull();
  });
});

describe('Adding and editing a card', () => {
  it('Add card asks for what is missing, then saves and says so', async () => {
    const onSaved = vi.fn();
    m.addCard.mockResolvedValue({ card: card('c9', 'SURY44444', { userId: 'u2', lastDigits: '44444' }) } as never);
    render(<CardsPanel canManage onSaved={onSaved} />);
    await screen.findByText('Abhinav Meduri');
    fireEvent.click(screen.getByRole('button', { name: /Add card/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add card' }));
    expect((await screen.findAllByText('Choose the cardholder')).length).toBeGreaterThan(0);
    expect(m.addCard).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector('#ccr-card-user')!);
    fireEvent.click(await screen.findByRole('option', { name: /Surya Somepalli/ }));
    fireEvent.change(document.querySelector('#ccr-card-digits')!, { target: { value: '44-444' } });
    expect((document.querySelector('#ccr-card-label') as HTMLInputElement).value).toBe('SURY44444');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add card' }));
    await waitFor(() => expect(m.addCard).toHaveBeenCalled());
    expect(m.addCard.mock.calls[0]![0]).toMatchObject({ userId: 'u2', issuer: 'amex', lastDigits: '44444', label: 'SURY44444' });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Card SURY44444 added'));
  });

  it('a card ID typed by hand stops following the name', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    fireEvent.click(screen.getByRole('button', { name: /Add card/ }));
    await screen.findByRole('dialog');
    fireEvent.change(document.querySelector('#ccr-card-label')!, { target: { value: 'mine-1' } });
    fireEvent.change(document.querySelector('#ccr-card-digits')!, { target: { value: '1234' } });
    expect((document.querySelector('#ccr-card-label') as HTMLInputElement).value).toBe('MINE-1');
  });

  it('shows the server’s refusal, with its per-field problems, and keeps the form open', async () => {
    m.addCard.mockRejectedValue(Object.assign(new Error('That person already has an Amex card'), { problems: { userId: 'Already has an Amex card' } }));
    render(<CardsPanel canManage onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    fireEvent.click(screen.getByRole('button', { name: /Add card/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(document.querySelector('#ccr-card-user')!);
    fireEvent.click(await screen.findByRole('option', { name: /Abhinav/ }));
    fireEvent.change(document.querySelector('#ccr-card-digits')!, { target: { value: '8888' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add card' }));
    expect((await screen.findAllByText(/already has an Amex card/i)).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('Edit opens the card with its own values; Save is off until something changes', async () => {
    m.editCard.mockResolvedValue({ card: card('c1', 'ABHI92001', { amexName: 'ABHINAV C MEDURI' }) } as never);
    const onSaved = vi.fn();
    render(<CardsPanel canManage onSaved={onSaved} />);
    await menu('ABHI92001', 'Edit');
    const dialog = await screen.findByRole('dialog');
    expect((document.querySelector('#ccr-card-digits') as HTMLInputElement).value).toBe('92001');
    expect((within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(document.querySelector('#ccr-card-amex')!, { target: { value: 'abhinav c meduri' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(m.editCard).toHaveBeenCalledWith('c1', expect.objectContaining({ amexName: 'ABHINAV C MEDURI' })));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Card ABHI92001 saved'));
  });

  it('a card with no holder offers Assign to a person', async () => {
    render(<CardsPanel canManage onSaved={() => {}} />);
    await menu('NOONE5555', 'Assign to a person');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

describe('Deactivate, reactivate and delete', () => {
  it('deactivates a card and says so', async () => {
    m.editCard.mockResolvedValue({ card: card('c1', 'ABHI92001', { active: false }) } as never);
    const onSaved = vi.fn();
    render(<CardsPanel canManage onSaved={onSaved} />);
    await menu('ABHI92001', 'Deactivate');
    await waitFor(() => expect(m.editCard).toHaveBeenCalledWith('c1', { active: false }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('ABHI92001 deactivated'));
  });

  it('reactivates a deactivated card (shown under the Deactivated filter)', async () => {
    m.editCard.mockResolvedValue({ card: card('c4', 'OLD11111', { userId: 'u3', active: true }) } as never);
    const onSaved = vi.fn();
    render(<CardsPanel canManage onSaved={onSaved} />);
    await screen.findByText('Abhinav Meduri');
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    await waitFor(() => expect(document.querySelector('#ccr-cf-status')).not.toBeNull());
    fireEvent.click(document.querySelector('#ccr-cf-status')!);
    fireEvent.click(await screen.findByRole('option', { name: /Deactivated/ }));
    await menu('OLD11111', 'Reactivate');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('OLD11111 active again'));
  });

  it('shows the server’s refusal when a change fails', async () => {
    m.editCard.mockRejectedValue(new Error('Could not save'));
    render(<CardsPanel canManage onSaved={() => {}} />);
    await menu('ABHI92001', 'Deactivate');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not save/);
  });

  it('asks before deleting, and leaves the card alone on No', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<CardsPanel canManage onSaved={() => {}} />);
    await menu('ABHI92001', 'Delete');
    expect(window.confirm).toHaveBeenCalledWith('Delete card ABHI92001? This can’t be undone.');
    expect(m.deleteCard).not.toHaveBeenCalled();
  });

  it('deletes after a yes and takes the card off the list', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    m.deleteCard.mockResolvedValue({} as never);
    const onSaved = vi.fn();
    render(<CardsPanel canManage onSaved={onSaved} />);
    await menu('ABHI9902', 'Delete');
    await waitFor(() => expect(m.deleteCard).toHaveBeenCalledWith('c2'));
    await waitFor(() => expect(screen.queryByText('ABHI9902')).toBeNull());
    expect(onSaved).toHaveBeenCalledWith('ABHI9902 deleted');
  });

  it('a card with expenses cannot be deleted; the server says so', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    m.deleteCard.mockRejectedValue(new Error('This card has expenses'));
    render(<CardsPanel canManage onSaved={() => {}} />);
    await menu('ABHI9902', 'Delete');
    expect((await screen.findByRole('alert')).textContent).toMatch(/has expenses/);
    expect(screen.getByText('ABHI9902')).toBeTruthy();
  });
});

describe('Cards the statements name that nobody has set up', () => {
  const unknown = { digits: '77777', issuer: 'amex', cardMember: 'NEW PERSON', charges: 2, cents: 5000, first: '2026-11-01', last: '2026-11-05', suggestedUserId: 'u2' };

  it('asks the statements for them only for a login that may set cards up, and lists them', async () => {
    st.loadStatements.mockResolvedValue({ unknownCards: [unknown], people: [{ id: 'u2', name: 'Surya Somepalli', role: 'sales_rep', location: 'Seattle', active: true }] } as never);
    render(<CardsPanel canManage canSetUp month="2026-11" onSaved={() => {}} />);
    expect(await screen.findByText(/Cards not set up · 1/)).toBeTruthy();
    expect(st.loadStatements).toHaveBeenCalledWith('2026-11');
  });

  it('asks nothing of the statements without the switch or a month, and survives a failed lookup', async () => {
    render(<CardsPanel canManage canSetUp={false} month="2026-11" onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    expect(st.loadStatements).not.toHaveBeenCalled();
    cleanup();
    clearCardsCache();
    st.loadStatements.mockRejectedValue(new Error('no'));
    render(<CardsPanel canManage canSetUp month="2026-11" onSaved={() => {}} />);
    await screen.findByText('Abhinav Meduri');
    expect(screen.queryByText(/Cards not set up/)).toBeNull();
  });
});

describe('On a phone', () => {
  it('stacks each person’s cards under their name, with the bank and the last digits', async () => {
    setPhone(true);
    render(<CardsPanel canManage onSaved={() => {}} />);
    expect(await screen.findByText('Abhinav Meduri')).toBeTruthy();
    expect(screen.getByText('2 cards')).toBeTruthy();
    expect(document.querySelector('table')).toBeNull();
    expect(screen.getByText(/Encore/)).toBeTruthy();
  });
});

describe('Coming back to the tab', () => {
  it('shows the last answer straight away and does not ask again within half a minute', async () => {
    const first = render(<CardsPanel canManage onSaved={() => {}} user={{ _id: 'me' }} />);
    await screen.findByText('Abhinav Meduri');
    first.unmount();
    render(<CardsPanel canManage onSaved={() => {}} user={{ _id: 'me' }} />);
    expect(screen.getByText('Abhinav Meduri')).toBeTruthy();
    expect(m.listCards).toHaveBeenCalledTimes(1);
  });
});
