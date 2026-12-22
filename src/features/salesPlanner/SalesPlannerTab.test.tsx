// @vitest-environment jsdom
// Sales Planner render: the week (weekday columns and the weekend rail), the
// Day and Month views, "+N more", the add / edit form (the shared schedule form) and its check, the
// delete check, a save and a delete reaching the API, a keyboard pick-up, and a
// refused load. The API is a fake keyed on the URL; the socket is a stand-in.
import { describe, it, expect, vi, afterEach, afterAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

// The clock is pinned to a Wednesday morning (only Date is faked, so timeouts and
// waiting still run). The Week view draws Monday to Friday as full columns and
// these tests look for today's column, so on a real Saturday or Sunday they
// failed (found 2026-11-22, a Sunday). Pinned before `iso` below runs.
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 10, 18, 8, 0, 0));
afterAll(() => { vi.useRealTimers(); });

const iso = (offset: number, hm: string) => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${hm}:00.000`;
};
const today = [
    { _id: 's1', customerId: { _id: 'c1', company: 'Pacific Granite' }, startTime: iso(0, '09:00'), activityType: 'Visit', status: 'Scheduled', notes: 'Bring the Moda binder' },
    { _id: 's2', customerId: { _id: 'c2', company: 'Stone River' }, startTime: iso(0, '11:00'), activityType: 'Call', status: 'Completed' },
    { _id: 's3', customerId: { _id: 'c3', company: 'Kent Marble' }, startTime: iso(0, '13:00'), activityType: 'Drop-off', status: 'Scheduled' },
    { _id: 's4', customerId: 'c4', startTime: iso(0, '15:00'), activityType: 'Other', status: 'Scheduled' }
];
let schedule: unknown[] = today;
let refuse = false;
let refuseDelete = false;
const calls: { url: string; method: string; body?: string }[] = [];
const answer = (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body as string | undefined });
    if (refuse) return Promise.resolve(new Response('{}', { status: 500 }));
    if (refuseDelete && init.method === 'DELETE') return Promise.resolve(new Response(JSON.stringify({ message: 'Only your own stops can be deleted.' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
    const body = (init.method || 'GET') === 'GET' ? schedule : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};
vi.mock('../../api/authFetch', () => ({ authFetch: (u: string, init?: RequestInit) => answer(u, init), resetSessionExpiredGuard() {} }));
vi.mock('socket.io-client', () => ({ io: () => ({ on() { return this; }, off() { return this; }, emit() { return this; }, disconnect() {}, connected: false }) }));

const { SalesPlannerTab } = await import('./index');

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLElement;
const view = async (label: string) => { fireEvent.click(button(label)); await settle(); };
// A stop's ⋯ menu (PlannerStopMenu): open the first one, then pick an item by its words.
const pick = (label: RegExp) => { fireEvent.click(screen.getAllByLabelText(/^More for/)[0]); fireEvent.click(screen.getByRole('menuitem', { name: label })); };
const next = async () => { fireEvent.click(screen.getByLabelText('Next')); await settle(); };
const options = [{ value: 'c1', label: 'Pacific Granite' }, { value: 'c2', label: 'Stone River' }];

async function open(props: Record<string, unknown> = {}) {
    render(<SalesPlannerTab customerOptions={options} currentUserId="u1" {...props} />);
    await settle();
    await view('Today');
}

beforeEach(() => { schedule = today; refuse = false; refuseDelete = false; calls.length = 0; });
afterEach(async () => { await view('Week'); cleanup(); });

describe('Sales Planner', () => {
    it('shows the week: five columns, the weekend rail, today\'s stops and the legend', async () => {
        await open();
        await view('Week');
        expect(document.querySelectorAll('.pl-col')).toHaveLength(5);
        expect(document.querySelector('.pl-rail')).not.toBeNull();
        expect(screen.getByText('Pacific Granite')).toBeTruthy();
        expect(screen.getByText('Bring the Moda binder')).toBeTruthy();
        expect(screen.getByText('4 stops today')).toBeTruthy();
        expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0);
        expect(document.querySelector('.pl-legend')?.textContent).toBe('VisitCallDrop-offOther');
        expect(calls[0].url).toMatch(/\/api\/schedule\?start=\d{4}-\d{2}-\d{2}T00:00:00\.000&end=\d{4}-\d{2}-\d{2}T23:59:59\.999$/);
    });

    it('switches to Day and Month; "+1 more" opens the day', async () => {
        await open();
        await view('Day');
        expect(document.querySelector('.pl-grid--day')).not.toBeNull();
        await view('Month');
        expect(document.querySelector('.pl-month')).not.toBeNull();
        expect(document.querySelectorAll('.pl-mrow').length).toBeGreaterThanOrEqual(4);
        fireEvent.click(button('+1 more'));
        await settle();
        expect(document.querySelector('.pl-grid--day')).not.toBeNull();
        expect(document.querySelectorAll('.pl-col .pl-item')).toHaveLength(4);
    });

    it('an empty week offers "Add a stop" on every weekday', async () => {
        schedule = [];
        await open();
        await next();
        expect(screen.getAllByText('Add a stop')).toHaveLength(5);
    });

    it('adds a stop: the form opens on the day, asks for a customer, then saves', async () => {
        const onScheduleChange = vi.fn();
        await open({ onScheduleChange });
        fireEvent.click(document.querySelectorAll('.pl-addday')[0]);
        await settle();
        expect(screen.getByText('Schedule activity')).toBeTruthy();
        fireEvent.click(document.querySelector('.fm-btn-primary') as Element);
        await settle();
        expect(screen.getAllByText('Pick a customer').length).toBeGreaterThan(0);
        expect(calls.find((c) => c.method === 'POST')).toBeUndefined();

        fireEvent.click(document.getElementById('sa-customer') as Element);
        await settle();
        fireEvent.click([...document.querySelectorAll('.fm-opt')].find((o) => o.textContent?.includes('Stone River')) as Element);
        fireEvent.click(document.querySelector('.fm-btn-primary') as Element);
        await settle();
        const post = calls.find((c) => c.method === 'POST');
        expect(post?.url).toMatch(/\/api\/schedule$/);
        // A type, a start and an end (30 minutes by default), and its own id so a repeat books once.
        const sent = JSON.parse(post!.body!);
        expect(sent).toMatchObject({ customerId: 'c2', activityType: 'Visit', notes: '' });
        expect(sent._id).toMatch(/^[a-f0-9]{24}$/);
        expect(new Date(sent.endTime).getTime() - new Date(sent.startTime).getTime()).toBe(30 * 60000);
        expect(onScheduleChange).toHaveBeenCalled();
        expect(screen.queryByText('Schedule activity')).toBeNull();
    });

    it('opens a day that has a 9:00 stop on the next free start, not on top of it', async () => {
        await open();
        fireEvent.click(document.querySelectorAll('.pl-addday')[0]);
        await settle();
        const text = document.querySelector('.fm-dialog')?.textContent || '';
        expect(text).toContain('Already on');
        expect(text).toContain('This visit');
    });

    it('edits a stop and saves it with PUT', async () => {
        await open();
        pick(/Edit schedule/);
        await settle();
        expect(screen.getByText('Edit activity')).toBeTruthy();
        expect((document.querySelector('.fm-dialog textarea') as HTMLTextAreaElement).value).toBe('Bring the Moda binder');
        fireEvent.click(document.querySelector('.fm-btn-primary') as Element);
        await settle();
        const put = calls.find((c) => c.method === 'PUT');
        expect(put?.url).toMatch(/\/api\/schedule\/s1$/);
        expect(JSON.parse(put!.body!)).toMatchObject({ customerId: 'c1', activityType: 'Visit', notes: 'Bring the Moda binder' });
    });

    it('clicking your own stop opens Edit schedule; the name still opens the profile', async () => {
        const onSelectCustomer = vi.fn();
        await open({ onSelectCustomer });
        const card = document.querySelector('.pl-item') as HTMLElement;
        fireEvent.click(card.querySelector('.pl-name') as Element);
        expect(onSelectCustomer).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('Edit activity')).toBeNull();
        fireEvent.click(card.querySelector('.pl-meta') as Element);
        await settle();
        expect(screen.getByText('Edit activity')).toBeTruthy();
    });

    it("clicking another person's stop opens View details, never Edit", async () => {
        const onViewDetails = vi.fn();
        schedule = [{ ...(today[1] as object), userId: 'u2', ownerName: 'Jesus B.' }];
        await open({ viewing: '&scope=team', includesMe: true, justMe: false, onViewDetails });
        const card = screen.getByText('Stone River').closest('.pl-item') as HTMLElement;
        fireEvent.click(card.querySelector('.pl-meta') as Element);
        await settle();
        expect(onViewDetails).toHaveBeenCalledWith({ customerId: 'c2', company: 'Stone River' });
        expect(screen.queryByText('Edit activity')).toBeNull();
    });

    it("a stop's menu starts Add visit / Add resource on its customer, between Open profile and Edit schedule", async () => {
        const onAddVisit = vi.fn();
        const onAddResource = vi.fn();
        await open({ onAddVisit, onAddResource, onSelectCustomer: vi.fn(), onViewDetails: vi.fn() });
        fireEvent.click(screen.getAllByLabelText(/^More for/)[0]);
        const words = screen.getAllByRole('menuitem').map((b) => b.textContent?.trim());
        expect(words).toEqual(['Directions', 'View details', 'Open profile', 'Add visit', 'Add resource', 'Edit schedule', 'Delete']);
        fireEvent.click(screen.getByRole('menuitem', { name: /Add visit/ }));
        expect(onAddVisit).toHaveBeenCalledWith({ _id: 'c1', company: 'Pacific Granite' });
        fireEvent.click(screen.getAllByLabelText(/^More for/)[0]);
        fireEvent.click(screen.getByRole('menuitem', { name: /Add resource/ }));
        expect(onAddResource).toHaveBeenCalledWith({ _id: 'c1', company: 'Pacific Granite' });
    });

    it('"Open in" is one compact field that lists the map apps when opened and remembers the pick', async () => {
        await open();
        fireEvent.click(screen.getAllByLabelText(/^More for/)[0]);
        const field = screen.getByLabelText(/^Open directions in: /);
        expect(field.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByRole('listbox')).toBeNull();
        fireEvent.click(field);
        const options = screen.getAllByRole('option').map((o) => o.textContent?.trim());
        expect(options).toContain('Google Maps');
        expect(options).toContain('Waze');
        fireEvent.click(screen.getByRole('option', { name: /Waze/ }).querySelector('button') as Element);
        expect(localStorage.length).toBeGreaterThan(0);
    });

    it('a login that cannot add visits sees no Add visit / Add resource in the menu', async () => {
        await open();
        fireEvent.click(screen.getAllByLabelText(/^More for/)[0]);
        expect(screen.queryByRole('menuitem', { name: /Add visit|Add resource/ })).toBeNull();
    });

    it('asks before deleting, and Escape closes the check', async () => {
        await open();
        pick(/Delete/);
        await settle();
        expect(screen.getByText('Delete this scheduled activity?')).toBeTruthy();
        fireEvent.keyDown(document, { key: 'Escape' });
        await settle();
        expect(screen.queryByText('Delete this scheduled activity?')).toBeNull();

        pick(/Delete/);
        await settle();
        fireEvent.click(document.querySelector('.pl-danger-btn') as Element);
        await settle();
        expect(calls.find((c) => c.method === 'DELETE')?.url).toMatch(/\/api\/schedule\/s1$/);
        expect(screen.queryByText('Delete this scheduled activity?')).toBeNull();
    });

    it('a refused delete keeps the check open and says why', async () => {
        refuseDelete = true;
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await open();
        pick(/Delete/);
        await settle();
        fireEvent.click(document.querySelector('.pl-danger-btn') as Element);
        await settle();
        expect(screen.getByText('Delete this scheduled activity?')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toBe('Only your own stops can be deleted.');
        expect((document.querySelector('.pl-danger-btn') as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(button('Cancel'));
        await settle();
        expect(screen.queryByText('Delete this scheduled activity?')).toBeNull();
        vi.mocked(console.error).mockRestore();
    });

    it('picks a stop up with Space and puts it down with Escape', async () => {
        await open();
        const card = document.querySelector('[data-planner-card="s1"]') as HTMLElement;
        fireEvent.keyDown(card, { key: ' ' });
        await settle();
        expect(document.querySelector('[data-planner-card="s1"]')?.className).toContain('is-grabbed');
        expect(document.querySelector('.pl-live')?.textContent).toContain('Pacific Granite picked up.');
        fireEvent.keyDown(document, { key: 'Escape' });
        await settle();
        expect(document.querySelector('.pl-live')?.textContent).toBe('Pacific Granite left where it was.');
        expect(document.querySelector('.is-grabbed')).toBeNull();
    });

    it('a refused load with nothing cached says so, with Try again', async () => {
        refuse = true;
        await open();
        // A span no earlier case has loaded, so nothing is cached for it.
        await view('Month');
        for (let i = 0; i < 6; i++) await next();
        expect(screen.getByRole('alert').textContent).toContain('Could not load the schedule.');
        expect(button('Try again')).toBeTruthy();
        refuse = false;
        await view('Today');
    });
});

describe('Sales Planner — the team calendar (teamScope.js)', () => {
    const team = [
        { _id: 't1', userId: 'u1', ownerName: 'Krish', customerId: { _id: 'c1', company: 'Pacific Granite' }, startTime: iso(0, '09:00'), activityType: 'Visit', status: 'Scheduled' },
        { _id: 't2', userId: 'u2', ownerName: 'Jesus B.', customerId: { _id: 'c2', company: 'Stone River' }, startTime: iso(0, '10:00'), activityType: 'Call', status: 'Scheduled' }
    ];
    const card = (name: string) => screen.getByText(name).closest('.pl-item') as HTMLElement;

    it("asks for the team, names whose each stop is, and leaves others' read only", async () => {
        schedule = team;
        await open({ viewing: '&scope=team', includesMe: true, justMe: false });
        expect(calls[0].url).toMatch(/&scope=team$/);
        expect(card('Stone River').textContent).toContain('Jesus B.');
        // Someone else's stop: Directions and Open profile, but nothing that changes it.
        fireEvent.click(card('Stone River').querySelector('[aria-label^="More for"]') as Element);
        expect(screen.queryByRole('menuitem', { name: /Directions/ })).not.toBeNull();
        expect(screen.queryByRole('menuitem', { name: /Edit schedule/ })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: /Delete/ })).toBeNull();
        fireEvent.keyDown(document, { key: 'Escape' });
        // Yours: the full menu.
        fireEvent.click(card('Pacific Granite').querySelector('[aria-label^="More for"]') as Element);
        expect(screen.queryByRole('menuitem', { name: /Edit schedule/ })).not.toBeNull();
        expect(screen.queryByRole('menuitem', { name: /Delete/ })).not.toBeNull();
        fireEvent.keyDown(document, { key: 'Escape' });
        // Moving needs your calendar alone.
        expect(card('Pacific Granite').getAttribute('draggable')).toBeNull();
        // You're in view, so each day still offers Add (the dashboard's + is the other way in).
        expect(document.querySelector('.pl-addday')).not.toBeNull();
    });

    it("offers no Add on a calendar you aren't in", async () => {
        schedule = [team[1]];
        await open({ viewing: '&scope=team&reps=u2', includesMe: false, justMe: false });
        expect(document.querySelector('.pl-addday')).toBeNull();
    });

    it("the dashboard's + asks for the form: it opens on your calendar, and not on one you aren't in", async () => {
        schedule = [team[1]];
        const taken = vi.fn();
        await open({ viewing: '&scope=team&reps=u2', includesMe: false, justMe: false, openAdd: true, onOpenAddTaken: taken });
        expect(taken).toHaveBeenCalled();
        expect(screen.queryByText('Schedule activity')).toBeNull();
        cleanup();
        const taken2 = vi.fn();
        await open({ openAdd: true, onOpenAddTaken: taken2 });
        await settle();
        expect(taken2).toHaveBeenCalled();
        expect(screen.getByText('Schedule activity')).toBeTruthy();
    });

    it("shows only the stops whose customer matches the dashboard's search", async () => {
        schedule = team;
        await open({ viewing: '&scope=team', includesMe: true, justMe: false, search: 'stone' });
        expect(screen.queryByText('Pacific Granite')).toBeNull();
        expect(screen.getByText('Stone River')).toBeTruthy();
    });

    it('is your own, movable calendar as before without it', async () => {
        await open();
        expect(card('Pacific Granite').getAttribute('draggable')).toBe('true');
        expect(card('Pacific Granite').textContent).not.toContain('Krish');
    });
});

describe('Sales Planner — the Week day header and a stop\'s menu', () => {
    it('puts the date first, says how full the day is, and offers a route icon from two stops', async () => {
        await open();
        await view('Week');
        const col = (document.querySelector('.pl-col.is-today') as HTMLElement);
        expect(col.querySelector('.pl-headleft .pl-dnum')).not.toBeNull();
        expect(col.querySelector('.pl-daysum')?.textContent).toMatch(/^4 stops · 9:00 AM – 3:00 PM$/);
        expect(col.querySelector('.pl-daysum i b')).not.toBeNull();
        // The route icon opens that day's Optimize route.
        fireEvent.click(col.querySelector('.pl-optday') as Element);
        await settle();
        expect(screen.getByText(/Re-order everything/)).toBeTruthy();
    });

    it('has no route icon on a day with fewer than two stops', async () => {
        schedule = [today[0]];
        await open();
        await view('Week');
        expect(document.querySelector('.pl-optday')).toBeNull();
        expect((document.querySelector('.pl-col.is-today .pl-daysum') as HTMLElement).textContent).toMatch(/^1 stop · 9:00 AM/);
    });

    it('lists Directions, Open profile, then Edit schedule and Delete under a line', async () => {
        await open({ onSelectCustomer: vi.fn() });
        fireEvent.click(screen.getAllByLabelText(/^More for/)[0]);
        const items = screen.getAllByRole('menuitem').map((i) => i.textContent?.trim());
        expect(items).toEqual(['Directions', 'Open profile', 'Edit schedule', 'Delete']);
        expect(document.querySelector('.pl-stopmenu [role="separator"]')).not.toBeNull();
    });
});
