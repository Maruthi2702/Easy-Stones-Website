// @vitest-environment jsdom
// The Route Planner's first round of changes, at the panel level (the map itself is faked in routePlanner.test.tsx).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import CustomersPanel from './panels/CustomersPanel';
import ToolsPanel from './panels/ToolsPanel';
import AreaLeads from './panels/AreaLeads';
import { useConfirm } from './useConfirm';
import type { ToolsPanelProps } from './panels/ToolsPanel';
import type { Lead, MapPin, Pin } from './types';

afterEach(cleanup);

const pin = (i: number, extra: Partial<Pin> = {}): Pin => ({ _id: `c${i}`, company: `Company ${String(i).padStart(4, '0')}`, city: 'Seattle', coordinates: { lat: 47.5 + i * 0.001, lng: -122.3 }, ...extra });

describe('Customers panel', () => {
    it('draws a page of customers and adds more on request', () => {
        const pins = Array.from({ length: 250 }, (_, i) => pin(i));
        const { container } = render(<CustomersPanel onClose={() => {}} pins={pins} onSelectCustomer={() => {}} />);
        expect(container.querySelectorAll('.rpv2-panel-list-row')).toHaveLength(100);
        fireEvent.click(screen.getByText(/Show 100 more \(150 not shown\)/));
        expect(container.querySelectorAll('.rpv2-panel-list-row')).toHaveLength(200);
        fireEvent.click(screen.getByText(/Show 50 more/));
        expect(container.querySelectorAll('.rpv2-panel-list-row')).toHaveLength(250);
        expect(screen.queryByText(/more \(/)).toBeNull();
    });

    it('offers Nearest only when it knows where you are, and shows the distance', () => {
        const pins = [pin(1), pin(2)];
        const { rerender } = render(<CustomersPanel onClose={() => {}} pins={pins} onSelectCustomer={() => {}} />);
        expect(screen.queryByRole('button', { name: 'Nearest' })).toBeNull();
        rerender(<CustomersPanel onClose={() => {}} pins={pins} from={{ lat: 47.5, lng: -122.3 }} onSelectCustomer={() => {}} />);
        fireEvent.click(screen.getByRole('button', { name: 'Nearest' }));
        expect(screen.getAllByText(/mi$|here$/).length).toBeGreaterThan(0);
    });

    it('sorts longest since the last visit with never-visited first', () => {
        const pins = [pin(1, { lastVisitAt: '2026-12-01' }), pin(2), pin(3, { lastVisitAt: '2026-01-01' })];
        render(<CustomersPanel onClose={() => {}} pins={pins} onSelectCustomer={() => {}} />);
        fireEvent.click(screen.getByRole('button', { name: 'Longest since visit' }));
        const names = screen.getAllByText(/^Company 000\d$/).map(n => n.textContent);
        expect(names).toEqual(['Company 0002', 'Company 0003', 'Company 0001']);
    });
});

describe('Tools panel stop order buttons', () => {
    const stops = [1, 2, 3].map(i => ({ ...pin(i), recency: { key: 'never', days: null, label: '' } }) as MapPin);
    const props = (reorder: ToolsPanelProps['onReorderStop']): ToolsPanelProps => ({
        onClose() {}, mode: null, onArmRadius() {}, onArmLasso() {}, selectedPins: stops,
        orderById: new Map(stops.map((s, i) => [s._id, i + 1])),
        colors: { never: '#999', overdue: '#a00', due: '#aa0', recent: '#0a0' },
        onRemovePoint() {}, onReorderStop: reorder, onSelectPin() {},
        can: { plan: true, replace: false, clear: false, manageCustomers: false, deleteCustomers: false }, saving: false,
        date: '2026-12-09', onDateChange() {}, startAt: '09:00', onStartAtChange() {}, stopMinutes: 45, onStopMinutesChange() {},
        day: [], summary: { stops: 0, miles: 0, drivingMinutes: 0, endsAt: null }, onScheduleDay() {},
        replaceExisting: false, onReplaceExistingChange() {}, onClearPlannedDay() {}, saved: null,
        scheduleOpen: false, onToggleSchedule() {},
        leads: { shape: null, leads: [], search: { query: '', onQueryChange() {}, onSearch() {}, searching: false, recent: [], onRemoveRecent() {} }, onSelect() {}, onSave() {}, saving: false, canSave: false }
    });

    it('moves a stop one place earlier or later, and not past either end', () => {
        const reorder = vi.fn();
        render(<ToolsPanel {...props(reorder)} />);
        fireEvent.click(screen.getByRole('button', { name: 'Move Company 0002 earlier' }));
        expect(reorder).toHaveBeenLastCalledWith('c2', 'c1');
        fireEvent.click(screen.getByRole('button', { name: 'Move Company 0002 later' }));
        expect(reorder).toHaveBeenLastCalledWith('c2', 'c3');
        expect((screen.getByRole('button', { name: 'Move Company 0001 earlier' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'Move Company 0003 later' }) as HTMLButtonElement).disabled).toBe(true);
    });
});

describe('Leads that are already customers', () => {
    const lead = (id: string, extra: Partial<Lead> = {}): Lead => ({ placeId: id, name: `Biz ${id}`, address: '', phone: '', types: [], coordinates: { lat: 47.6, lng: -122.3 }, addressParts: { street: '', city: 'Seattle', state: 'WA', zipCode: '' }, ...extra });

    it('shows a Customer tag instead of the save button', () => {
        const onSave = vi.fn();
        render(<AreaLeads shape={{ type: 'radius', center: { lat: 47.6, lng: -122.3 }, radiusMeters: 1000 }} leads={[lead('a'), lead('b', { customerId: 'c9', customerName: 'Biz b' })]}
            search={{ query: '', onQueryChange() {}, onSearch() {}, searching: false, recent: [], onRemoveRecent() {} }} onSelect={() => {}} onSave={onSave} saving={false} canSave />);
        expect(screen.getByRole('button', { name: 'Save Biz a as a lead' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Save Biz b as a lead' })).toBeNull();
        expect(screen.getByText('Customer')).toBeTruthy();
    });
});

describe('useConfirm', () => {
    const Probe = ({ onAnswer }: { onAnswer: (a: boolean) => void }) => {
        const { confirm, dialog } = useConfirm();
        return <><button onClick={async () => onAnswer(await confirm('Delete Acme?'))}>ask</button>{dialog}</>;
    };

    it('asks in the page and answers true on Delete, false on Cancel', async () => {
        const answers: boolean[] = [];
        render(<Probe onAnswer={a => answers.push(a)} />);
        fireEvent.click(screen.getByText('ask'));
        expect(screen.getByText('Delete Acme?')).toBeTruthy();
        await act(async () => { fireEvent.click(screen.getByText('Delete')); });
        expect(screen.queryByText('Delete Acme?')).toBeNull();
        fireEvent.click(screen.getByText('ask'));
        await act(async () => { fireEvent.click(screen.getByText('Cancel')); });
        expect(answers).toEqual([true, false]);
    });
});
