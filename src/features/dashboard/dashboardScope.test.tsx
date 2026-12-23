// @vitest-environment jsdom
// Keep real location/people state and exercise the requests the dashboard sends.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboardData, LIVE_REFRESH_DELAY_MS } from './useDashboardData';
import { narrowPeople, visiblePeople } from '../../utils/teamScope';
import { repTotals } from './repBreakdown';
import type { Loose } from '../../types/records';

const fixtures = vi.hoisted(() => ({ staff: [
    { _id: 'admin', role: 'admin', isSalesRep: true, displayName: 'Admin', location: 'Seattle', assignedLocations: ['*'] },
    { _id: 'manager', role: 'manager', isSalesRep: true, displayName: 'Manager', location: 'Seattle', assignedLocations: ['Seattle', 'Dallas'] },
    { _id: 'sea', role: 'sales_rep', isSalesRep: true, displayName: 'Seattle Rep', location: 'Seattle', assignedLocations: ['Seattle'] },
    { _id: 'dal', role: 'sales_rep', isSalesRep: true, displayName: 'Dallas Rep', location: 'Dallas', assignedLocations: ['Dallas'] },
    { _id: 'atl', role: 'sales_rep', isSalesRep: true, displayName: 'Atlanta Rep', location: 'Atlanta', assignedLocations: ['Atlanta'] }
] }));
vi.mock('../../api/salesRepOptions', () => ({ useStaffList: () => fixtures.staff }));
const request = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('../../api/authFetch', () => ({ authFetch: request }));

let viewer: Loose;
const locations = ['Seattle', 'Dallas', 'Atlanta'];
const deps = (live: { customerRefreshTrigger?: number; resourceRefreshTrigger?: number; active?: boolean } = {}) => ({ currentUser: viewer, currentUserId: String(viewer.id), locations, customers: [], customerRefreshTrigger: 0, resourceRefreshTrigger: 0, ...live });
const scopedRows = (url: URL) => {
    const visible = visiblePeople(viewer, fixtures.staff);
    const picked = narrowPeople(visible, { reps: url.searchParams.get('reps')?.split(',') || [], location: url.searchParams.get('location') || '' }, fixtures.staff);
    return fixtures.staff.filter(person => picked === '*' || picked.has(person._id)).map(person => ({
        _id: `visit-${person._id}`, createdBy: person._id, uploadedBy: person._id, customerName: `Customer ${person._id}`,
        date: '2026-11-05', followUp: 'Call', followUpDate: '2026-11-06'
    }));
};
const reply = (input: string | URL | Request) => {
    const url = new URL(String(input), 'http://localhost');
    const rows = scopedRows(url);
    return Response.json(url.pathname.endsWith('/stats') ? { visits: rows.length, resources: rows.length, followUp: rows.length } : rows);
};
const calls = (path = '/dashboard/visits') => request.mock.calls.map(([url]) => new URL(String(url), 'http://localhost')).filter(url => url.pathname.endsWith(path));

beforeEach(() => {
    sessionStorage.clear();
    viewer = { ...fixtures.staff[0], id: 'admin', permissions: ['view_dashboard', 'view_all_visits', 'view_team_calendar'] };
    request.mockReset(); request.mockImplementation(async url => reply(url));
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('dashboard People across branches', () => {
    it('opens on Me with no location, mixes branches by ticking, and resets every list page', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.stats.visits).toBe(1));
        expect(result.current.dashboardLocation).toBe('');
        expect(calls().at(-1)?.searchParams.get('reps')).toBe('admin');
        expect(calls().at(-1)?.searchParams.get('location')).toBeNull();
        act(() => result.current.showMyTeam());
        await waitFor(() => expect(result.current.stats.visits).toBe(5));
        act(() => {
            result.current.setCurrentVisitsPage(3); result.current.setCurrentResourcesPage(3); result.current.setCurrentFollowUpPage(3);
        });
        act(() => result.current.setDashboardPeople(['sea', 'dal']));
        await waitFor(() => expect(result.current.stats.visits).toBe(2));
        expect([result.current.currentVisitsPage, result.current.currentResourcesPage, result.current.currentFollowUpPage]).toEqual([1, 1, 1]);
        // One Seattle rep and one Dallas rep together: the case a single Location could not show.
        expect(result.current.memoizedFilteredVisits.map(row => row.createdBy).sort()).toEqual(['dal', 'sea']);
    });

    it('ticks and unticks a whole branch from its heading', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        act(() => result.current.setDashboardPeople(['atl']));
        act(() => result.current.setBranchPeople(['sea', 'manager', 'admin'], true));
        await waitFor(() => expect(result.current.dashboardPeople.sort()).toEqual(['admin', 'atl', 'manager', 'sea']));
        act(() => result.current.setBranchPeople(['atl'], false));
        expect(result.current.dashboardPeople.sort()).toEqual(['admin', 'manager', 'sea']);
    });

    it('sends the same reps and custom dates to every dashboard endpoint, never a location', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        request.mockClear();
        act(() => {
            result.current.setDashboardPeople(['dal']);
            result.current.setDashboardRange('custom', '2026-11-01', '2026-11-05');
        });
        // A pick waits RANGE_CHANGE_DELAY_MS before it reads.
        await waitFor(() => expect(calls('/dashboard/resources').length).toBeGreaterThan(0));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        for (const path of ['/dashboard/stats', '/dashboard/visits', '/dashboard/resources', '/dashboard/followups/panel']) {
            const urls = calls(path);
            expect(urls.length).toBeGreaterThan(0);
            for (const url of urls) {
                expect(url.searchParams.get('location')).toBeNull();
                expect(url.searchParams.get('reps')).toBe('dal');
                // The separate all-time follow-up inventory intentionally has no range.
                if (url.searchParams.get('filterType') === 'followup') continue;
                expect(url.searchParams.get('from')).toBe('2026-11-01');
                expect(url.searchParams.get('to')).toBe('2026-11-05');
            }
        }
    });

    it('offers a multi-location manager only reps at their assigned branches, under those headings', async () => {
        viewer = { ...fixtures.staff[1], id: 'manager', permissions: ['view_dashboard', 'view_branch_visits'] };
        const { result } = renderHook(() => useDashboardData(deps()));
        expect(result.current.dashboardLocationOptions).toEqual([]);
        expect(result.current.peopleOptions.map(person => person.value).sort()).toEqual(['dal', 'manager', 'sea']);
        expect(Object.fromEntries(result.current.peopleOptions.map(person => [person.value, person.location]))).toEqual({ manager: 'Seattle', sea: 'Seattle', dal: 'Dallas' });
        act(() => { result.current.showMyTeam(); });
        await waitFor(() => expect(result.current.stats.visits).toBe(3));
        expect(result.current.memoizedFilteredVisits.some(row => row.createdBy === 'atl' || row.createdBy === 'admin')).toBe(false);
    });

    it("drops a remembered pick the viewer can no longer see", async () => {
        viewer = { ...fixtures.staff[1], id: 'manager', permissions: ['view_dashboard', 'view_branch_visits'] };
        sessionStorage.setItem('salesDashboard.people.manager', JSON.stringify(['atl', 'dal']));
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardPeople).toEqual(['dal']));
    });

    it('does not expose a People or location choice to an own-only rep', async () => {
        viewer = { ...fixtures.staff[2], id: 'sea', permissions: ['view_dashboard'] };
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.stats.visits).toBe(1));
        expect(result.current.canPickPeople).toBe(false);
        expect(result.current.dashboardLocationOptions).toEqual([]);
        expect(result.current.peopleOptions).toEqual([]);
        act(() => result.current.setDashboardPeople(['atl']));
        expect(result.current.dashboardPeople).toEqual(['sea']);
        expect(result.current.memoizedFilteredVisits.map(row => row.createdBy)).toEqual(['sea']);
    });

    it('makes By rep totals match the lists and drills down to one rep', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        act(() => { result.current.setDashboardRange('all'); result.current.setVisitsView('byRep'); });
        await waitFor(() => expect(result.current.stats.visits).toBe(5));
        expect(repTotals(result.current.repRows)).toMatchObject({ visits: 5, resources: 5, followUps: 5 });
        act(() => result.current.showRepWork('dal'));
        await waitFor(() => expect(result.current.stats.visits).toBe(1));
        expect(result.current.visitsView).toBe('list');
        expect(result.current.dashboardPeople).toEqual(['dal']);
    });

    it('ignores older list and totals responses after a quick People switch', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        const pending: (() => void)[] = [];
        request.mockImplementation(async input => {
            const url = new URL(String(input), 'http://localhost');
            const response = reply(input);
            return url.searchParams.get('reps') === 'dal'
                ? new Promise(resolveReply => { pending.push(() => resolveReply(response)); }) : response;
        });
        act(() => result.current.setDashboardPeople(['dal']));
        await waitFor(() => expect(pending.length).toBeGreaterThan(0));
        act(() => result.current.setDashboardPeople(['atl']));
        await waitFor(() => expect(result.current.memoizedFilteredVisits[0]?.createdBy).toBe('atl'));
        await act(async () => { pending.forEach(resolveReply => resolveReply()); });
        expect(result.current.memoizedFilteredVisits.map(row => row.createdBy)).toEqual(['atl']);
        expect(result.current.stats.visits).toBe(1);
        expect(result.current.memoizedFilteredResources.map(row => row.uploadedBy)).toEqual(['atl']);
    });

    it('reloads totals when access is revoked even if the filter query stays the same', async () => {
        sessionStorage.setItem('salesDashboard.people.admin', '[]');
        const { result, rerender } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.stats.visits).toBe(5));
        const before = calls('/dashboard/stats').length;
        viewer = { ...viewer, permissions: ['view_dashboard'] };
        rerender();
        await waitFor(() => expect(calls('/dashboard/stats').length).toBeGreaterThan(before));
        await waitFor(() => expect(result.current.stats.visits).toBe(1));
    });

    it("sends the People pick to the team calendar, and Me is out of it when you pick others", async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        act(() => result.current.setDashboardPeople(['dal']));
        await waitFor(() => expect(calls('/schedule').at(-1)?.searchParams.get('reps')).toBe('dal'));
        expect(calls('/schedule').at(-1)?.searchParams.get('location')).toBeNull();
        expect(result.current.calendarIncludesMe).toBe(false);
    });

    it('does not count cancelled stops in the Calendar tile', async () => {
        const day = new Date().toLocaleDateString('en-CA');
        request.mockImplementation(async input => String(input).includes('/api/schedule?') ? Response.json([
            { _id: 'scheduled', userId: 'admin', startTime: `${day}T09:00:00.000`, status: 'Scheduled' },
            { _id: 'cancelled', userId: 'admin', startTime: `${day}T10:00:00.000`, status: 'Cancelled' }
        ]) : reply(input));
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.allSchedules).toHaveLength(2));
        expect(result.current.todayScheduleCount).toBe(1);
    });
});

describe('dashboard live changes', () => {
    it('coalesces saved visits into three reads without resources, customers or schedules', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        request.mockClear();
        vi.useFakeTimers();
        try {
            act(() => result.current.refreshVisits());
            act(() => result.current.refreshVisits());
            expect(request).not.toHaveBeenCalled();
            await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_DELAY_MS); });
            // No all-time follow-up list: only By rep reads it (ISS-P-02).
            expect(request).toHaveBeenCalledTimes(3);
            expect(calls('/dashboard/stats')).toHaveLength(1);
            expect(calls('/dashboard/visits')).toHaveLength(1);
            expect(calls('/dashboard/followups/panel')).toHaveLength(1);
            expect(calls('/dashboard/resources')).toHaveLength(0);
            expect(calls('/schedule')).toHaveLength(0);
        } finally { vi.useRealTimers(); }
    });

    it('retains a resource invalidation when a visit arrives in the same burst', async () => {
        const live = { customerRefreshTrigger: 0, resourceRefreshTrigger: 0, active: true };
        const { result, rerender } = renderHook(() => useDashboardData(deps(live)));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        request.mockClear();
        vi.useFakeTimers();
        try {
            live.resourceRefreshTrigger++; rerender();
            act(() => result.current.refreshVisits());
            await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_DELAY_MS); });
            expect(request).toHaveBeenCalledTimes(4);
            expect(calls('/dashboard/resources')).toHaveLength(1);
        } finally { vi.useRealTimers(); }
    });

    it('defers a visit refresh while hidden and uses the latest filters on return', async () => {
        const live = { active: true };
        const { result, rerender } = renderHook(() => useDashboardData(deps(live)));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        live.active = false; rerender();
        request.mockClear();
        vi.useFakeTimers();
        try {
            act(() => result.current.refreshVisits());
            await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_DELAY_MS * 2); });
            expect(request).not.toHaveBeenCalled();
            live.active = true; rerender();
            await act(async () => { vi.advanceTimersByTime(0); });
            expect(request).toHaveBeenCalledTimes(3);
        } finally { vi.useRealTimers(); }
    });

    it('reloads once per burst of changes, keeping the tiles on screen meanwhile', async () => {
        const live = { customerRefreshTrigger: 0, resourceRefreshTrigger: 0, active: true };
        const { result, rerender } = renderHook(() => useDashboardData(deps(live)));
        await waitFor(() => expect(result.current.statsLoading).toBe(false));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        const before = calls('/dashboard/stats').length;
        vi.useFakeTimers();
        try {
            // A visit save sends customer_update and resource_update: two bumps, one reload.
            live.customerRefreshTrigger = 1; rerender();
            live.resourceRefreshTrigger = 1; rerender();
            expect(calls('/dashboard/stats').length).toBe(before);
            await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_DELAY_MS); });
            expect(calls('/dashboard/stats').length).toBe(before + 1);
            // Same query: no "…" or "Loading" while it reloads.
            expect(result.current.statsLoading).toBe(false);
            expect(result.current.dashboardTableLoading).toBe(false);
        } finally { vi.useRealTimers(); }
    });

    it('waits while the dashboard is not on screen, then reloads when it is', async () => {
        const live = { customerRefreshTrigger: 0, resourceRefreshTrigger: 0, active: true };
        const { result, rerender } = renderHook(() => useDashboardData(deps(live)));
        await waitFor(() => expect(result.current.statsLoading).toBe(false));
        live.active = false; rerender();
        const before = calls('/dashboard/stats').length;
        vi.useFakeTimers();
        try {
            live.customerRefreshTrigger = 1; rerender();
            live.customerRefreshTrigger = 2; rerender();
            await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_DELAY_MS * 5); });
            expect(calls('/dashboard/stats').length).toBe(before);
            live.active = true; rerender();
            await act(async () => { vi.advanceTimersByTime(0); });
            expect(calls('/dashboard/stats').length).toBe(before + 1);
        } finally { vi.useRealTimers(); }
    });

    it('reads nothing while another page is open, loads once when the Dashboard is first shown, and not again on each return (audit R-10)', async () => {
        const live = { active: false };
        const { rerender } = renderHook(() => useDashboardData(deps(live)));
        await act(async () => { await Promise.resolve(); });
        expect(calls('/dashboard/stats')).toHaveLength(0);
        expect(calls('/dashboard/visits')).toHaveLength(0);
        live.active = true; rerender();
        await waitFor(() => expect(calls('/dashboard/stats')).toHaveLength(1));
        live.active = false; rerender();
        live.active = true; rerender();
        await act(async () => { await Promise.resolve(); });
        expect(calls('/dashboard/stats')).toHaveLength(1);
    });

    it('still shows loading for a new range', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.statsLoading).toBe(false));
        let resolveStats: () => void = () => {};
        request.mockImplementation(async url => {
            if (String(url).includes('/dashboard/stats')) await new Promise<void>(done => { resolveStats = done; });
            return reply(url);
        });
        act(() => result.current.setDashboardRange('7days'));
        await waitFor(() => expect(result.current.statsLoading).toBe(true));
        await act(async () => { resolveStats(); });
        await waitFor(() => expect(result.current.statsLoading).toBe(false));
    });
});

describe('dashboard reads (ISS-P-02, ISS-P-04)', () => {
    const followUpLists = () => calls('/dashboard/visits').filter(url => url.searchParams.get('filterType') === 'followup');

    it('reads the all-time follow-up list only while By rep is open, and not again for a new range', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        expect(followUpLists()).toHaveLength(0);
        act(() => result.current.setVisitsView('byRep'));
        expect(result.current.repRowsLoading).toBe(true);
        await waitFor(() => expect(followUpLists()).toHaveLength(1));
        await waitFor(() => expect(result.current.repRowsLoading).toBe(false));
        expect(result.current.repRows.length).toBeGreaterThan(0);
        act(() => result.current.setDashboardRange('30days'));
        await waitFor(() => expect(calls('/dashboard/stats').some(url => url.searchParams.get('timeRange') === '30days')).toBe(true));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        // A range change rereads the visits (By rep is open, so the list is asked for again with them,
        // but never for the range: its query has no timeRange of its own).
        for (const url of followUpLists()) expect(url.searchParams.get('timeRange')).toBe('all');
        act(() => result.current.setVisitsView('list'));
        const before = followUpLists().length;
        act(() => result.current.refreshVisits());
        await new Promise(r => setTimeout(r, LIVE_REFRESH_DELAY_MS + 200));
        expect(followUpLists()).toHaveLength(before);
    }, 10_000);

    it('reads once, for the last pick, after a quick run of range clicks', async () => {
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(result.current.dashboardTableLoading).toBe(false));
        request.mockClear();
        act(() => result.current.setDashboardRange('7days'));
        act(() => result.current.setDashboardRange('90days'));
        act(() => result.current.setDashboardRange('1day'));
        await waitFor(() => expect(calls('/dashboard/stats').length).toBeGreaterThan(0));
        await new Promise(r => setTimeout(r, 300));
        expect(calls('/dashboard/stats').map(url => url.searchParams.get('timeRange'))).toEqual(['1day']);
        expect(calls('/dashboard/visits').map(url => url.searchParams.get('timeRange'))).toEqual(['1day']);
    });

    it('cancels a read that a newer one replaced, without showing an error', async () => {
        const signals: AbortSignal[] = [];
        request.mockImplementation(async (url, init) => {
            if (String(url).includes('/dashboard/stats')) {
                const signal = (init as RequestInit | undefined)?.signal;
                if (signal) signals.push(signal);
                // The first read is slow: it is still on its way when the new pick reads.
                const wait = signals.length === 1 ? 2000 : 10;
                await new Promise((resolve, reject) => { signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))); setTimeout(resolve, wait); });
            }
            return reply(url);
        });
        const { result } = renderHook(() => useDashboardData(deps()));
        await waitFor(() => expect(signals.length).toBeGreaterThan(0));
        act(() => result.current.setDashboardRange('30days'));
        await waitFor(() => expect(signals.length).toBe(2));
        expect(signals[0].aborted).toBe(true);
        expect(signals[1].aborted).toBe(false);
        await waitFor(() => expect(result.current.statsLoading).toBe(false), { timeout: 1500 });
        expect(Object.values(result.current.dashboardErrors ?? {}).filter(Boolean)).toEqual([]);
    });
});
