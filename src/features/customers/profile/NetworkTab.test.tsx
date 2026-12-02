// @vitest-environment jsdom
// Customer profile → Network: partners in a section per type, filtered, sorted, opened and unlinked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: { permissions: [] }, loading: false }) }));
vi.mock('../../../api/authFetch', () => ({ authFetch: () => Promise.resolve(new Response('{}')) }));

const { default: NetworkTab } = await import('./NetworkTab');

const noop = () => {};
const partner = (o: Record<string, unknown>) => ({ _id: `id-${o.company}`, status: 'Onboarded', customerType: 'Dealer', ...o });
const partners = [
    partner({ company: 'Zion Builders', customerType: 'Builder', contactName: 'Laura Cartwright', phone: '3603934733', lastVisitDate: '2026-11-17', status: 'Trying to Onboard' }),
    partner({ company: 'Slusher Luxury Homes', customerType: 'Builder', contactName: 'Trent Slusher', phone: '(360) 296-1089', lastVisitDate: '2026-11-17', status: 'New Lead' }),
    partner({ company: 'Faber Construction', customerType: 'Contractor', contactName: 'Ben Faber', phone: '3603543500', lastVisitDate: '2026-06-29', status: 'Contacted / In Discussion' }),
    partner({ company: 'Highline Construction', customerType: 'Contractor', contactName: 'Trevor Swezey', lastVisitDate: null }),
    partner({ company: 'Lynden Interiors', customerType: 'Designer', contactName: 'Ryan Winkler', phone: '3603197177', lastVisitDate: '2026-11-18', status: 'Not Interested' }),
    partner({ company: "Casey's Flooring", customerType: 'Floor Covering', contactName: 'Casey', phone: '3606531313', lastVisitDate: '2026-10-13' })
];
const customer = { company: 'Stone Pros', associatedCustomers: partners };
const renderTab = (over: Record<string, unknown> = {}) => {
    const props = { customer, onOpenCustomer: vi.fn(), onUnlink: vi.fn(), onLinkPartner: vi.fn(), ...over };
    render(<NetworkTab {...props} />);
    return props;
};

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-01T12:00:00')); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// "Contractors 2 · 2 need a visit": the section's name, its count, and its warning when it has one.
const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => {
    const part = (cls: string) => h.querySelector(`.${cls}`)?.textContent ?? '';
    return [part('nw-gname'), part('nw-gcount'), part('nw-gstale')].filter(Boolean).join(' · ');
});

describe('Network tab', () => {
    it('has a section per type in the owner\'s order, builders together, each with its count', () => {
        renderTab();
        expect(headings()).toEqual(['Builders · 2', 'Contractors · 2 · 2 need a visit', 'Designers · 1', 'Other · 1 · 1 needs a visit']);
        const builders = within(screen.getByRole('region', { name: 'Builders' })).getAllByRole('listitem');
        expect(builders.map((li) => li.querySelector('.nw-name')?.textContent)).toEqual(['Slusher Luxury Homes', 'Zion Builders']);
    });
    it('shows the contact, a formatted phone link, the status and how long ago the last visit was', () => {
        renderTab();
        const row = screen.getByText('Faber Construction').closest('li')!;
        expect(row.textContent).toContain('Ben Faber');
        expect(row.textContent).toContain('In discussion');
        expect(row.textContent).toContain('5 months ago');
        const tel = within(row).getByRole('link');
        expect(tel.textContent).toBe('(360) 354-3500');
        expect(tel.getAttribute('href')).toBe('tel:3603543500');
        const none = screen.getByText('Highline Construction').closest('li')!;
        expect(none.textContent).toContain('Never visited');
        expect(none.textContent).toContain('No phone');
    });
    it('names a type that has no section of its own beside the partner, in Other', () => {
        renderTab();
        expect(within(screen.getByText("Casey's Flooring").closest('li')!).getByText('Floor covering')).toBeTruthy();
    });
    it('opens a partner from its name, from the row, or from its ⋯ menu', () => {
        const { onOpenCustomer } = renderTab();
        fireEvent.click(screen.getByText('Zion Builders'));
        expect(onOpenCustomer).toHaveBeenLastCalledWith(partners[0]);
        fireEvent.click(screen.getByText('Ben Faber'));
        expect(onOpenCustomer).toHaveBeenLastCalledWith(partners[2]);
        fireEvent.click(screen.getByLabelText('Actions for Lynden Interiors'));
        fireEvent.click(screen.getByRole('menuitem', { name: /View profile/ }));
        expect(onOpenCustomer).toHaveBeenLastCalledWith(partners[4]);
        expect(onOpenCustomer).toHaveBeenCalledTimes(3);
    });
    it('does not open the profile when the phone link is used', () => {
        const { onOpenCustomer } = renderTab();
        fireEvent.click(within(screen.getByText('Faber Construction').closest('li')!).getByRole('link'));
        expect(onOpenCustomer).not.toHaveBeenCalled();
    });

    it('asks before unlinking: Keep link leaves it, Unlink removes it', () => {
        const { onUnlink } = renderTab();
        fireEvent.click(screen.getByLabelText('Actions for Zion Builders'));
        fireEvent.click(screen.getByRole('menuitem', { name: /Unlink partner/ }));
        expect(screen.getByRole('alertdialog').textContent).toContain('Unlink Zion Builders?');
        expect(screen.getByRole('alertdialog').textContent).toContain('Only the link between Stone Pros and Zion Builders is removed');
        fireEvent.click(screen.getByText('Keep link'));
        expect(onUnlink).not.toHaveBeenCalled();
        expect(screen.queryByRole('alertdialog')).toBeNull();
        fireEvent.click(screen.getByLabelText('Actions for Zion Builders'));
        fireEvent.click(screen.getByRole('menuitem', { name: /Unlink partner/ }));
        fireEvent.click(screen.getByText('Unlink'));
        expect(onUnlink).toHaveBeenCalledWith('id-Zion Builders', 'Zion Builders');
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('Needs a visit keeps only partners not visited in 45 days, and drops the empty sections', () => {
        renderTab();
        expect(screen.getByText('Needs a visit').closest('button')!.textContent).toContain('3');
        fireEvent.click(screen.getByText('Needs a visit'));
        expect(headings()).toEqual(['Contractors · 2 · 2 need a visit', 'Other · 1 · 1 needs a visit']);
        expect(screen.queryByText('Zion Builders')).toBeNull();
        fireEvent.click(screen.getByText('All'));
        expect(screen.getByText('Zion Builders')).toBeTruthy();
    });
    it('searches name, contact and phone, and offers to clear when nothing matches', () => {
        renderTab();
        const box = screen.getByLabelText('Search partners');
        fireEvent.change(box, { target: { value: 'winkler' } });
        expect(headings()).toEqual(['Designers · 1']);
        fireEvent.change(box, { target: { value: '354-3500' } });
        expect(screen.getByText('Faber Construction')).toBeTruthy();
        expect(screen.queryByText('Lynden Interiors')).toBeNull();
        fireEvent.change(box, { target: { value: 'zzz' } });
        expect(screen.getByRole('status').textContent).toContain('No partners match.');
        fireEvent.click(screen.getByText('Clear filters'));
        expect(screen.getByText('Zion Builders')).toBeTruthy();
        expect((box as HTMLInputElement).value).toBe('');
    });
    it('Collapse all hides the rows and Expand all brings them back; a heading toggles its own section', () => {
        renderTab();
        fireEvent.click(screen.getByText('Collapse all'));
        expect(screen.queryByText('Zion Builders')).toBeNull();
        expect(screen.getByText('Expand all')).toBeTruthy();
        fireEvent.click(screen.getByText('Expand all'));
        expect(screen.getByText('Zion Builders')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: /^Builders\b/ }));
        expect(screen.queryByText('Zion Builders')).toBeNull();
        expect(screen.getByText('Faber Construction')).toBeTruthy();
    });
    it('sorts each section by last visit, longest ago (or never) first, and back by name', () => {
        renderTab();
        const order = () => within(screen.getByRole('region', { name: 'Contractors' })).getAllByRole('listitem').map((li) => li.querySelector('.nw-name')?.textContent);
        expect(order()).toEqual(['Faber Construction', 'Highline Construction']);
        fireEvent.click(screen.getByRole('button', { name: 'Sort by last visit' }));
        expect(order()).toEqual(['Highline Construction', 'Faber Construction']);
        fireEvent.click(screen.getByRole('button', { name: 'Sort by last visit' }));
        expect(order()).toEqual(['Faber Construction', 'Highline Construction']);
        fireEvent.click(screen.getByRole('button', { name: 'Sort by partner' }));
        expect(order()).toEqual(['Faber Construction', 'Highline Construction']);
    });
    it('has a phone-width Sort button that switches between name and last visit', () => {
        renderTab();
        fireEvent.click(screen.getByText('Sort: Name'));
        expect(screen.getByText('Sort: Last visit')).toBeTruthy();
    });

    it('pages with the shared pager once there are more partners than rows per page', () => {
        const many = Array.from({ length: 60 }, (_, i) => partner({ company: `Builder ${String(i).padStart(2, '0')}`, customerType: 'Builder', lastVisitDate: '2026-11-20' }));
        renderTab({ customer: { company: 'Stone Pros', associatedCustomers: many } });
        expect(screen.getAllByRole('listitem')).toHaveLength(50);
        expect(screen.getByText(/of 60/)).toBeTruthy();
        fireEvent.click(screen.getByLabelText(/page 2/i));
        expect(screen.getAllByRole('listitem')).toHaveLength(10);
    });

    it('invites the first link when there are none', () => {
        const { onLinkPartner } = renderTab({ customer: {} });
        fireEvent.click(screen.getByText('Link partner'));
        expect(onLinkPartner).toHaveBeenCalled();
    });
});
