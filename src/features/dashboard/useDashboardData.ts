import React, { useCallback, useEffect, useState } from 'react';
import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import { getLocalISOString } from '../../utils/dateUtils';
import { DEFAULT_ROWS_PER_PAGE } from '../../components/shared/paginationConfig';
import { canAddVisit, visitViewScope } from '../../utils/visitAccess.ts';
import { usePeopleOptions } from '../../api/myTeam';
import { peopleDefault, repsParam, includesPerson, parseStoredPeople, showsWhoLogged, togglePerson, tickBranch, untickBranch, sanitizePeople, isJustMe, MY_TEAM } from './dashboardPeople';
import { repBreakdown } from './repBreakdown';
import { canSeeTeamCalendar } from '../../utils/teamScope.ts';
import { resourceExportRows } from './resources/resourceList';
import { rangeQuery } from './dashboardFocus';
import { DEFAULT_FOLLOW_UP_FILTERS, followUpsInView, withFilters } from '../../utils/followUpList';
import type { FollowUpFilters, FollowUpRange } from '../../utils/followUpList';
import { todayISO } from '../../components/shared/calendar/calendarDates';
import type { Loose } from '../../types/records';
import { useVisitLocations, fetchVisitLocations, fetchResourceLocations } from '../../api/visitLocations';
import { visitExportRows } from './visitExport';
import { matchesWhere } from '../../utils/visitLocation';
import type { WhereFilter } from '../../utils/visitLocation';
import { VISIT_PERMISSIONS } from '../../utils/visitAccess';
import { useVisitTypes } from '../../api/typeLists';

/**
 * The Sales dashboard's data (MIGRATION_NOTES.md §4, step A6): the time
 * range, branch filter and search; the tiles' counts; the Sales Visits,
 * Resources and Follow-up lists and their pages; the calendar's schedule; and
 * the Excel exports. Moved out of SalesPage unchanged — the page reads every
 * value under the name it always had. `patchDashboardVisit` /
 * `removeDashboardVisit` let a visit saved anywhere show here at once.
 */
const DASHBOARD_TABS = ['visits', 'resources', 'followups', 'planner', 'leads'];

export type DashboardDeps = {
    currentUser: Loose | null;
    locations: unknown[];
    /** The Customers tab's first page — names for planner rows. */
    customers: Loose[];
    currentUserId: string | null;
    /** Bumped when customers or resources change (socket), to refetch. */
    customerRefreshTrigger: number;
    resourceRefreshTrigger: number;
    /** The dashboard is on screen. A live change while it isn't waits until it is. */
    active?: boolean;
};

/**
 * Live changes (anyone's save, anywhere) arriving within this long of each
 * other are one reload: a visit save sends two events, an import several.
 */
export const LIVE_REFRESH_DELAY_MS = 2000;
/** A new range / People / branch pick waits this long, so a quick run of clicks reads once. */
export const RANGE_CHANGE_DELAY_MS = 150;
/** A read cancelled because a newer one replaced it: not an error to show. */
const isAbort = (error: unknown) => error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: string })?.name === 'AbortError';

export function useDashboardData({ currentUser, currentUserId, customerRefreshTrigger, resourceRefreshTrigger, active = true }: DashboardDeps) {
        // Dashboard State (Required for memoized values)
    // One time range for the whole dashboard (dashboardFocus.ts's RANGES); Custom has its days.
    const [dashboardTimeRange, setDashboardTimeRange] = useState('1day');
    const [rangeFrom, setRangeFrom] = useState('');
    const [rangeTo, setRangeTo] = useState('');
    const setDashboardRange = (id: string, from = '', to = '') => {
        setDashboardTimeRange(id);
        setRangeFrom(id === 'custom' ? from : '');
        setRangeTo(id === 'custom' ? to : '');
    };
    const rangeParam = rangeQuery(dashboardTimeRange, rangeFrom, rangeTo);
    // No Location filter on the dashboard (2026-11-18): People and Location both
    // decided whose work you see and could contradict each other (Atlanta reps
    // with Seattle chosen showed nothing). Branches are headings inside People
    // now, and which ones an admin or manager is offered comes from their Visits
    // permissions (usePeopleOptions, teamScope's branchHeadingFor). The panels
    // still take a location, always empty, so the old `?location=` the server
    // answers is never sent from here.
    const dashboardLocationOptions: string[] = [];
    const dashboardLocation = '';
    // The People filter (dashboardPeople.ts): whose work the page shows, for
    // anyone who can see more than their own. Opens on Me; a different pick is
    // remembered for the session, like the location. The location narrows by
    // where the people work (teamScope.js — by the rep's branch).
    const me = String(currentUserId || '');
    // Access can change without changing the query (My team / All locations).
    // Re-read every rollup under the current server-side permissions then too.
    const dashboardAccessKey = JSON.stringify([me, currentUser?.permissions, currentUser?.assignedLocations]);
    const canPickPeople = visitViewScope(currentUser).kind !== 'own';
    const peopleOptions = usePeopleOptions(currentUser, currentUserId);
    const peopleKey = `salesDashboard.people.${me}`;
    const readPeople = (key: string): string[] | null => {
        try { return parseStoredPeople(sessionStorage.getItem(key)); } catch { return null; }
    };
    const [pickedPeople, setPickedPeople] = useState<string[] | null>(() => (me ? readPeople(peopleKey) : null));
    // Read again when the signed-in person changes (adjusting state in render, not an effect, so the first fetch already has it).
    const [peopleFor, setPeopleFor] = useState(me);
    if (peopleFor !== me) {
        setPeopleFor(me);
        setPickedPeople(me ? readPeople(peopleKey) : null);
    }
    // A remembered pick is checked against who they may see now.
    const dashboardPeople = canPickPeople ? sanitizePeople(pickedPeople ?? peopleDefault(me), peopleOptions, me) : peopleDefault(me);
    const peopleParam = canPickPeople ? repsParam(dashboardPeople) : '';
    const dashboardLocationParam = (dashboardLocation ? `&location=${encodeURIComponent(dashboardLocation)}` : '') + peopleParam;
    // The calendar follows the same filter for anyone with Users & Roles →
    // Visits → Team calendar (teamScope.js): '' while it's just them (their own
    // calendar, as before), else the team calendar's query for
    // /api/schedule?scope=team. Others' stops are read only.
    const teamCalendar = canPickPeople && canSeeTeamCalendar(currentUser);
    const calendarViewing = teamCalendar && (!isJustMe(dashboardPeople, me) || Boolean(dashboardLocation))
        ? `&scope=team${repsParam(dashboardPeople)}${dashboardLocation ? `&location=${encodeURIComponent(dashboardLocation)}` : ''}`
        : '';
    const myLocations = peopleOptions.find((o) => o.value === me)?.locations;
    const calendarIncludesMe = !calendarViewing || (includesPerson(dashboardPeople, me)
        && (!dashboardLocation || !myLocations || myLocations.includes(dashboardLocation)));
    const [dashboardSearchTerm, setDashboardSearchTerm] = useState('');

    // The tab is kept in the address (?dtab=) so a refresh or a shared link opens the same tab.
    const [activeDashboardTab, setActiveDashboardTabState] = useState<string>(() => {
        try {
            const t = new URLSearchParams(window.location.search).get('dtab');
            return t && DASHBOARD_TABS.includes(t) ? t : 'visits';
        } catch { return 'visits'; }
    });
    const setActiveDashboardTab = useCallback((tab: string) => {
        setActiveDashboardTabState(tab);
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('tab') !== 'dashboard') return;
            url.searchParams.set('dtab', tab);
            window.history.replaceState(window.history.state, '', url);
        } catch { /* the tab still switches without the address */ }
    }, []);
    const [todayScheduleCount, setTodayScheduleCount] = useState(0);
    const [stats, setStats] = useState<Loose>({ visits: 0, keyVisits: 0, bids: 0, followUp: 0, resources: 0 });
    const [statsLoading, setStatsLoading] = useState(true);
    const [dashboardVisits, setDashboardVisits] = useState<Loose[]>([]);
    const [dashboardResources, setDashboardResources] = React.useState<Loose[]>([]);
    const [dashboardFollowups, setDashboardFollowups] = React.useState<Loose[]>([]);
    // The Visits tab's Follow-ups panel: the few rows the server picked (own request, so it never holds the table up).
    const [followUpPanel, setFollowUpPanel] = React.useState<Loose[]>([]);
    // Dashboard → Follow-ups' Status / Due, kept here so the Follow-up tile and By
    // rep count what the tab lists (owner, 2026-11-01) and a pick outlives a tab switch.
    const [followUpFilters, setFollowUpFilters] = useState<FollowUpFilters>(DEFAULT_FOLLOW_UP_FILTERS);
    const followUpPanelReqRef = React.useRef(0);
    // Sales Visits → List | By rep. Only By rep needs every follow-up in scope (its Follow-ups and
    // Late columns), so that list is read only while By rep is open (ISS-P-02).
    const [visitsView, setVisitsViewRaw] = useState<'list' | 'byRep'>('list');
    const followUpListWanted = canPickPeople && visitsView === 'byRep';
    const followUpListWantedRef = React.useRef(followUpListWanted);
    followUpListWantedRef.current = followUpListWanted;
    // The query the all-time follow-up list on hand was read for (null: none yet).
    const [followUpListFor, setFollowUpListFor] = React.useState<string | null>(null);
    const followUpListReqRef = React.useRef(0);
    // One AbortController per read: a newer read of the same part cancels the older one, so a
    // quick run of range clicks doesn't leave the server answering every one (ISS-P-04). The
    // request numbers (…ReqRef) still decide what may be shown.
    const controllersRef = React.useRef<Record<string, AbortController | undefined>>({});
    const freshSignal = (part: string) => {
        controllersRef.current[part]?.abort();
        const controller = new AbortController();
        controllersRef.current[part] = controller;
        return controller.signal;
    };
    const [dashboardDataLoading, setDashboardDataLoading] = React.useState(false);
    // False until the first fetchDashboardData finishes. dashboardDataLoading
    // starts false (other logic keys off it), so on its own the tables showed
    // "No data available" between the workspace spinner going away and the
    // first response landing — which read as an empty dashboard.
    const [dashboardLoaded, setDashboardLoaded] = React.useState(false);
    const [dashboardErrors, setDashboardErrors] = useState<Record<string, string | null>>({});
    const loadError = (part: string, message: string | null) => setDashboardErrors(previous => ({ ...previous, [part]: message }));
    // Bumped each time the lists are read again (a save anywhere refetches
    // them), so Dashboard → Follow-ups, which loads its own, catches up too.
    const [dashboardDataVersion, setDashboardDataVersion] = React.useState(0);
    const [allSchedules, setAllSchedules] = useState<Loose[]>([]);

    // Fetch Dashboard Stats from Backend — merged into one effect with fetchDashboardData below
    // Each dashboard fetch is numbered and only the latest may write its
    // result. Without this, a slow earlier request (the unfiltered "All" range
    // takes ~1s) could land after a quick later one (a location filter that
    // matches nothing) and overwrite it — the filter "not working".
    const dashboardStatsReqRef = React.useRef(0);
    const dashboardDataReqRef = React.useRef(0);
    const dashboardResourcesReqRef = React.useRef(0);
    // The query the tiles / lists on screen were loaded for. Reading the same
    // query again is a refresh (a save, a live change): what's showing stays
    // until the new answer lands, instead of the tiles going to "…" and the
    // tables to "Loading". Only a new range, location or People pick shows it.
    const statsShownForRef = React.useRef<string | null>(null);
    const dataShownForRef = React.useRef<string | null>(null);

    const fetchDashboardStats = useCallback(async () => {
        const reqId = ++dashboardStatsReqRef.current;
        const query = rangeParam + dashboardLocationParam;
        if (statsShownForRef.current !== query) setStatsLoading(true);
        try {
            const localDate = new Date().toLocaleDateString('en-CA');
            const response = await authFetch(`${API_URL}/api/dashboard/stats?${rangeParam}&localDate=${localDate}${dashboardLocationParam}`, { signal: freshSignal('stats') });
            if (!response.ok) throw new Error(`Stats request failed (${response.status})`);
            const data = await response.json();
            if (reqId === dashboardStatsReqRef.current) { setStats(data); loadError('stats', null); statsShownForRef.current = query; }
        } catch (error) {
            if (isAbort(error)) return;
            console.error('Error fetching dashboard stats:', error);
            if (reqId === dashboardStatsReqRef.current) loadError('stats', 'summary totals');
        } finally {
            if (reqId === dashboardStatsReqRef.current) setStatsLoading(false);
        }
    }, [rangeParam, dashboardLocationParam]);

    const fetchFollowUpPanel = useCallback(async () => {
        const reqId = ++followUpPanelReqRef.current;
        try {
            const localDateStr = new Date().toLocaleDateString('en-CA');
            const res = await authFetch(`${API_URL}/api/dashboard/followups/panel?${rangeParam}&localDate=${localDateStr}${dashboardLocationParam}`, { signal: freshSignal('followUpPanel') });
            if (!res.ok) throw new Error(`Follow-ups request failed (${res.status})`);
            const rows = await res.json();
            if (!Array.isArray(rows)) throw new Error('Invalid follow-ups response');
            if (reqId === followUpPanelReqRef.current) { setFollowUpPanel(rows); loadError('followUpPanel', null); }
        } catch (error) {
            if (isAbort(error)) return;
            console.error('Error fetching follow-up panel:', error);
            if (reqId === followUpPanelReqRef.current) loadError('followUpPanel', 'follow-ups');
        }
    }, [rangeParam, dashboardLocationParam]);

    // Every follow-up in scope, for By rep only: it counts them by the Follow-ups tab's rule
    // (followUpList.ts) for the range on screen. Not tied to the range, so a range change doesn't
    // read it again.
    const fetchFollowUpList = useCallback(async () => {
        const reqId = ++followUpListReqRef.current;
        const query = dashboardLocationParam;
        try {
            const localDateStr = new Date().toLocaleDateString('en-CA');
            const res = await authFetch(`${API_URL}/api/dashboard/visits?timeRange=all&localDate=${localDateStr}&filterType=followup${dashboardLocationParam}`, { signal: freshSignal('followUpList') });
            if (!res.ok) throw new Error(`Follow-up list request failed (${res.status})`);
            const rows = await res.json();
            if (!Array.isArray(rows)) throw new Error('Invalid follow-up list response');
            if (reqId === followUpListReqRef.current) { setDashboardFollowups(rows); setFollowUpListFor(query); loadError('followUpList', null); }
        } catch (error) {
            if (isAbort(error)) return;
            console.error('Error fetching the follow-up list:', error);
            if (reqId === followUpListReqRef.current) loadError('followUpList', 'follow-ups');
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- freshSignal and loadError only touch refs and setters
    }, [dashboardLocationParam]);

    // Fetch Independent Dashboard Data
    const fetchDashboardData = useCallback(async ({ visitsOnly = false }: { visitsOnly?: boolean } = {}) => {
        const reqId = ++dashboardDataReqRef.current;
        const resourceReqId = visitsOnly ? null : ++dashboardResourcesReqRef.current;
        const query = rangeParam + dashboardLocationParam;
        if (dataShownForRef.current !== query) setDashboardDataLoading(true);
        fetchFollowUpPanel(); // not awaited: the table doesn't wait for the panel
        try {
            const localDateStr = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
            // Resources have their own request guard and error. A visit-only
            // refresh can overlap this read without discarding or hiding it.
            const resourcesJob = resourceReqId === null ? null : (async () => {
                try {
                    const response = await authFetch(`${API_URL}/api/dashboard/resources?${rangeParam}&localDate=${localDateStr}${dashboardLocationParam}`, { signal: freshSignal('resources') });
                    if (!response.ok) throw new Error(`Resources request failed (${response.status})`);
                    const rows = await response.json();
                    if (!Array.isArray(rows)) throw new Error('Invalid resources response');
                    if (resourceReqId === dashboardResourcesReqRef.current) {
                        setDashboardResources(rows);
                        loadError('resources', null);
                    }
                } catch (error) {
                    if (isAbort(error)) return;
                    console.error('Error fetching dashboard resources:', error);
                    if (resourceReqId === dashboardResourcesReqRef.current) loadError('resources', 'resources');
                }
            })();
            // By rep's all-time follow-up list is its own read (fetchFollowUpList), only while By rep is open.
            if (followUpListWantedRef.current) fetchFollowUpList(); // not awaited, like the panel
            const [visitsRes] = await Promise.all([
                authFetch(`${API_URL}/api/dashboard/visits?${rangeParam}&localDate=${localDateStr}${dashboardLocationParam}`, { signal: freshSignal('visits') }),
                resourcesJob
            ]);
            if (!visitsRes.ok) throw new Error('Dashboard list request failed');
            const visits = await visitsRes.json();
            if (!Array.isArray(visits)) throw new Error('Invalid dashboard list response');
            if (reqId !== dashboardDataReqRef.current) return; // superseded — see dashboardDataReqRef

            setDashboardVisits(visits);
            loadError('data', null);
            dataShownForRef.current = query;
            setDashboardDataVersion((v) => v + 1);
        } catch (error) {
            if (isAbort(error)) return;
            console.error('Error fetching dashboard data:', error);
            // Resources report their own failure ('resources'), so this part is only the visits list.
            if (reqId === dashboardDataReqRef.current) loadError('data', 'visits');
        } finally {
            if (reqId === dashboardDataReqRef.current) {
                setDashboardDataLoading(false);
                setDashboardLoaded(true);
            }
        }
    }, [rangeParam, dashboardLocationParam, fetchFollowUpPanel, fetchFollowUpList]);

    // A dashboard table with no rows yet while its data is still on the way
    // says so, instead of claiming there's nothing there.
    const dashboardTableLoading = dashboardDataLoading || !dashboardLoaded;

    // A new range, location, People pick or access: load both at once, now.
    // It covers any live change still waiting (below).
    const liveChangeWaitingRef = React.useRef(false);
    const fullRefreshWaitingRef = React.useRef(false);
    const [visitRefreshTrigger, setVisitRefreshTrigger] = useState(0);
    const refreshVisits = useCallback(() => setVisitRefreshTrigger(value => value + 1), []);
    // Read the dashboard's lists when it is first on screen, and again only if what they are for changed (range, location,
    // People pick, access) — not on every visit to the tab, and not at all for someone who opens Credit Card Receipts, Customers
    // or the Route Planner and never the Dashboard (audit R-10, 2026-12-23: that page used to fire ~8 Dashboard reads on open,
    // including the all-time follow-up list). A live change meanwhile is waited for by the effect below.
    // The first load goes at once; a change after it waits RANGE_CHANGE_DELAY_MS so three quick
    // range or People clicks read once, for the last one (ISS-P-04).
    const loadedFor = React.useRef<{ stats: unknown; data: unknown; access: unknown } | null>(null);
    const firstLoadDoneRef = React.useRef(false);
    useEffect(() => {
        if (!active) return;
        const last = loadedFor.current;
        if (last && last.stats === fetchDashboardStats && last.data === fetchDashboardData && last.access === dashboardAccessKey) return;
        liveChangeWaitingRef.current = false;
        fullRefreshWaitingRef.current = false;
        // Remembered when the read goes, so a tab closed inside the delay still loads on the next show.
        const load = () => { loadedFor.current = { stats: fetchDashboardStats, data: fetchDashboardData, access: dashboardAccessKey }; Promise.all([fetchDashboardStats(), fetchDashboardData()]); };
        if (!firstLoadDoneRef.current) { firstLoadDoneRef.current = true; load(); return; }
        const timer = window.setTimeout(load, RANGE_CHANGE_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [active, fetchDashboardStats, fetchDashboardData, dashboardAccessKey]);

    // By rep opened (or its People / branch changed while open): read the follow-up list if the one
    // on hand isn't for this query.
    useEffect(() => {
        if (followUpListWanted && followUpListFor !== dashboardLocationParam) fetchFollowUpList();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- followUpListFor is the answer, not a reason to ask again
    }, [followUpListWanted, dashboardLocationParam, fetchFollowUpList, dashboardAccessKey]);
    // Cancel whatever is still on its way when the dashboard goes away.
    useEffect(() => () => { Object.values(controllersRef.current).forEach((c) => c?.abort()); }, []);

    // A change somewhere else (the socket's customer / resource triggers —
    // anyone's save, at any branch): reload quietly, once per burst
    // (LIVE_REFRESH_DELAY_MS), and only while the dashboard is on screen; a
    // change while it isn't waits and reloads when it's opened again.
    const fullTriggers = `${customerRefreshTrigger}:${resourceRefreshTrigger}`;
    const fullTriggersSeenRef = React.useRef(fullTriggers);
    const liveTriggers = `${fullTriggers}:${visitRefreshTrigger}`;
    const liveTriggersSeenRef = React.useRef(liveTriggers);
    useEffect(() => {
        const justChanged = liveTriggers !== liveTriggersSeenRef.current;
        if (justChanged) {
            liveTriggersSeenRef.current = liveTriggers;
            liveChangeWaitingRef.current = true;
        }
        if (fullTriggers !== fullTriggersSeenRef.current) {
            fullTriggersSeenRef.current = fullTriggers;
            fullRefreshWaitingRef.current = true;
        }
        if (!active || !liveChangeWaitingRef.current) return;
        const timer = window.setTimeout(() => {
            liveChangeWaitingRef.current = false;
            const visitsOnly = !fullRefreshWaitingRef.current;
            fullRefreshWaitingRef.current = false;
            Promise.all([fetchDashboardStats(), fetchDashboardData({ visitsOnly })]);
        }, justChanged ? LIVE_REFRESH_DELAY_MS : 0);
        return () => window.clearTimeout(timer);
    }, [liveTriggers, fullTriggers, active, fetchDashboardStats, fetchDashboardData]);

    // Fetch schedules for the dashboard
    const schedulesReqRef = React.useRef(0);
    const fetchSchedules = useCallback(async () => {
        const reqId = ++schedulesReqRef.current;
        try {
            // Fetch a broad range of schedules for the dashboard (e.g., +/- 1 month)
            const now = new Date();
            const start = new Date(now);
            start.setMonth(now.getMonth() - 1);
            const end = new Date(now);
            end.setMonth(now.getMonth() + 1);

            // Use getLocalISOString to avoid UTC conversion logic
            const response = await authFetch(`${API_URL}/api/schedule?start=${getLocalISOString(start)}&end=${getLocalISOString(end)}${calendarViewing}`);
            if (!response.ok) throw new Error(`Schedule request failed (${response.status})`);
            {
                const data = await response.json();
                if (!Array.isArray(data)) throw new Error('Invalid schedule response');
                if (reqId !== schedulesReqRef.current) return;
                loadError('schedules', null);
                setAllSchedules(data);

                // Update today's count from the fetched data
                const todayStart = new Date();
                todayStart.setHours(0, 0, 0, 0);
                const todayEnd = new Date();
                todayEnd.setHours(23, 59, 59, 999);

                const todayCount = data.filter((s: Loose) => {
                    const d = new Date(s.startTime);
                    return s.status !== 'Cancelled' && d >= todayStart && d <= todayEnd;
                }).length;
                setTodayScheduleCount(todayCount);
            }
        } catch (error) {
            console.error('Error fetching schedules:', error);
            if (reqId === schedulesReqRef.current) loadError('schedules', 'calendar');
        }
    }, [calendarViewing]);

    useEffect(() => {
        fetchSchedules();
    }, [fetchSchedules, dashboardAccessKey]);

    const dashboardDateRangeStart = React.useMemo(() => {
        // If we are using the dedicated dashboardVisits/dashboardResources from the backend,
        // we should trust the backend's date filtering. 
        // We only use this local start date if we fallback to the allVisits/allResources lists.
        if (dashboardVisits.length > 0 || dashboardResources.length > 0) return null;

        const now = new Date();

        let start;
        switch (dashboardTimeRange) {
            case '1day':
                start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
                break;
            case '7days':
                start = new Date();
                start.setDate(now.getDate() - 7);
                start.setHours(0, 0, 0, 0);
                break;
            case '30days':
                start = new Date();
                start.setDate(now.getDate() - 30);
                start.setHours(0, 0, 0, 0);
                break;
            case '90days':
                start = new Date();
                start.setDate(now.getDate() - 90);
                start.setHours(0, 0, 0, 0);
                break;
            case 'year':
                start = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
                break;
            case 'all':
                return null;
            default:
                start = null;
        }
        return start;
    }, [dashboardTimeRange, dashboardVisits.length, dashboardResources.length]);


    // Whether the viewer may see other people's visits and resources at all.
    const seesOthers = React.useMemo(() => visitViewScope(currentUser).kind !== 'own', [currentUser]);
    // Whether to offer Add Visit / Add Resource anywhere (Users & Roles → Visits → Add).
    const canAddVisits = canAddVisit(currentUser);

    // Visit types (Admin → Visit Types): search matches the label rows show, not only the stored name.
    const visitTypes = useVisitTypes();
    const visitTypeList = visitTypes.types;
    const typeLabelOf = (name: unknown): string | undefined => (name ? visitTypeList.find((t) => t.name === String(name))?.label : undefined);
    const visitsBeforeWhere = React.useMemo(() => {
        const startDate = dashboardDateRangeStart;
        const searchLower = dashboardSearchTerm.toLowerCase();
        const currentUserIdStr = currentUserId?.toString();

        // Always the server's list, which is already scoped to who may see what
        // (dashboardScope in src/utils/dashboardMatch.ts: a manager only their
        // branches). The "All" range used to read allVisits instead — built from
        // the Customers tab's current page, unscoped and only one page deep.
        const sourceVisits = dashboardVisits;

        const filtered = sourceVisits.filter(v => {
            if (!v) return false;

            // If using dashboardVisits, backend already filtered by date.
            // Only apply dateMatch if we fell back to allVisits.
            const isFromBackend = sourceVisits === dashboardVisits;

            // Use a robust date parser for comparison/sort
            const parseDate = (d: unknown, ca: unknown): Date => {
                if (!d && !ca) return new Date(0);
                const dateStr = d || ca;
                if (typeof dateStr !== 'string') return new Date((dateStr as number) || 0);

                if (dateStr.includes('/')) {
                    const [m, day, y] = dateStr.split('/');
                    return new Date(Number(y), Number(m) - 1, Number(day));
                }
                return new Date(dateStr);
            };

            const visitDate = parseDate(v.date, v.createdAt);
            const dateMatch = isFromBackend || !startDate || visitDate >= startDate;

            // Anyone allowed to see others' visits gets what the server sent.
            const userMatch = seesOthers || v.createdBy?.toString() === currentUserIdStr || v.creatorId?.toString() === currentUserIdStr;

            const searchMatch = !dashboardSearchTerm ||
                (v.customerName?.toLowerCase().includes(searchLower)) ||
                (v.notes?.toLowerCase().includes(searchLower)) ||
                (v.purpose?.toLowerCase().includes(searchLower)) ||
                // The label managers set, which is what the row shows (ISS-UX-05).
                (typeLabelOf(v.purpose)?.toLowerCase().includes(searchLower));



            // Exclude system entries from visits tab
            const systemEntryExclude = true;

            return dateMatch && userMatch && searchMatch && systemEntryExclude;
        });

        const parseSortDate = (v: Loose): number => {
            if (!v.date && !v.createdAt) return 0;
            const ds = v.date || v.createdAt;
            if (typeof ds !== 'string') return new Date(ds).getTime();
            if (ds.includes('/')) {
                const [m, d, y] = ds.split('/');
                return new Date(Number(y), Number(m) - 1, Number(d)).getTime();
            }
            return new Date(ds).getTime();
        };

        return [...filtered].sort((a, b) => parseSortDate(b) - parseSortDate(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- typeLabelOf reads visitTypeList, the list that changes
    }, [dashboardVisits, dashboardDateRangeStart, seesOthers, currentUserId, dashboardSearchTerm, visitTypeList]);

    // Where visits were logged (src/utils/visitLocation.ts), for the "Where logged" filter and By rep's
    // On site column. Only people with the "See where visits were logged" switch get either; the server
    // still answers only for the readings they may see. The marks are fetched when one of them needs them.
    const canSeeLocations = (currentUser?.permissions || []).includes(VISIT_PERMISSIONS.SEE_LOCATION);
    const [whereFilter, setWhereFilterRaw] = useState<WhereFilter>('any');
    const needMarks = canSeeLocations && (whereFilter !== 'any' || visitsView === 'byRep');
    const visitMarks = useVisitLocations(
        needMarks ? dashboardVisits.filter((v) => v && !v._saving).map((v) => String(v._id)) : [], needMarks
    );
    const memoizedFilteredVisits = React.useMemo(
        () => (whereFilter === 'any' || !canSeeLocations ? visitsBeforeWhere : visitsBeforeWhere.filter((v) => matchesWhere(visitMarks[String(v._id)], whereFilter))),
        [visitsBeforeWhere, whereFilter, canSeeLocations, visitMarks]
    );

    const memoizedFilteredResources = React.useMemo(() => {
        const startDate = dashboardDateRangeStart;
        const searchLower = dashboardSearchTerm.toLowerCase();
        const currentUserIdStr = currentUserId?.toString();

        // Always the server's list, scoped like the visits above; falling back to
        // allResources (the Customers tab's page) bypassed that scope.
        const sourceResources = dashboardResources;

        const filtered = sourceResources.filter(r => {
            if (!r) return false;

            // If using dashboardResources, backend already filtered by date.
            const isFromBackend = sourceResources === dashboardResources;
            const resourceDate = new Date(r.date || r.createdAt);
            const dateMatch = isFromBackend || !startDate || resourceDate >= startDate;

            // Anyone allowed to see others' resources gets what the server sent.
            const userMatch = seesOthers || (
                r.uploadedBy?.toString() === currentUserIdStr ||
                r.createdBy?.toString() === currentUserIdStr ||
                r.uploaderId?.toString() === currentUserIdStr
            );

            const searchMatch = !dashboardSearchTerm ||
                (r.customerName?.toLowerCase().includes(searchLower)) ||
                (r.description?.toLowerCase().includes(searchLower)) ||
                (r.resourceType?.toLowerCase().includes(searchLower)) ||
                (r.notes?.toLowerCase().includes(searchLower)) ||
                (r.city?.toLowerCase().includes(searchLower)) ||
                (r.uploadedByName?.toLowerCase().includes(searchLower));

            return dateMatch && userMatch && searchMatch;
        });

        const parseSortDate = (r: Loose): number => {
            if (!r.date && !r.createdAt) return 0;
            const ds = r.date || r.createdAt;
            if (typeof ds !== 'string') return new Date(ds).getTime();
            if (ds.includes('/')) {
                const [m, d, y] = ds.split('/');
                return new Date(Number(y), Number(m) - 1, Number(d)).getTime();
            }
            return new Date(ds).getTime();
        };

        return [...filtered].sort((a, b) => parseSortDate(b) - parseSortDate(a));
    }, [dashboardResources, dashboardDateRangeStart, seesOthers, currentUserId, dashboardSearchTerm]);

    // Pagination State
    // The open tab's page is kept in the address (?dp=) next to ?dtab=, so a refresh or a
    // shared link opens the same page. (?p= is the Customers list's, not this page's.)
    const pageInAddress = (tab: string) => {
        try {
            const q = new URLSearchParams(window.location.search);
            if (q.get('dtab') !== tab) return 1;
            return Math.max(1, parseInt(q.get('dp') || '', 10) || 1);
        } catch { return 1; }
    };
    const [currentVisitsPage, setCurrentVisitsPage] = useState(() => pageInAddress('visits'));
    const [currentFollowUpPage, setCurrentFollowUpPage] = useState(() => pageInAddress('followups'));
    const [currentResourcesPage, setCurrentResourcesPage] = useState(() => pageInAddress('resources'));
    const openTabPage = activeDashboardTab === 'visits' ? currentVisitsPage
        : activeDashboardTab === 'resources' ? currentResourcesPage
        : activeDashboardTab === 'followups' ? currentFollowUpPage : 1;
    useEffect(() => {
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('tab') !== 'dashboard') return;
            if (openTabPage > 1) url.searchParams.set('dp', String(openTabPage));
            else url.searchParams.delete('dp');
            window.history.replaceState(window.history.state, '', url);
        } catch { /* the page still changes without the address */ }
    }, [openTabPage, activeDashboardTab]);
    const [visitsPerPage, setVisitsPerPage] = useState(DEFAULT_ROWS_PER_PAGE);
    // The visible page of visits, memoized (declared after the page state it reads): passed inline as `.slice(...)` it
    // was a new array on every render of this page, which VisitsListDetail read
    // as "the list changed" — a photo request per keystroke anywhere on the page.
    const pagedDashboardVisits = React.useMemo(
        () => memoizedFilteredVisits.slice((currentVisitsPage - 1) * visitsPerPage, currentVisitsPage * visitsPerPage),
        [memoizedFilteredVisits, currentVisitsPage, visitsPerPage]
    );

    const handleVisitsPerPageChange = (newVal: number) => {
        setVisitsPerPage(newVal);
        setCurrentVisitsPage(1);
        setCurrentFollowUpPage(1);
        setCurrentResourcesPage(1);
    };

    // The panels still hand a location change back; there's no location to set.
    const handleDashboardLocationChange = () => {};

    // The People filter shares the same rule: any change starts every list on page 1.
    const setDashboardPeople = (people: string[]) => {
        setPickedPeople(people);
        try { sessionStorage.setItem(peopleKey, JSON.stringify(people)); } catch { /* private mode: not remembered */ }
        setCurrentVisitsPage(1);
        setCurrentFollowUpPage(1);
        setCurrentResourcesPage(1);
    };
    // A branch heading's All / None.
    const setBranchPeople = (ids: string[], on: boolean) => setDashboardPeople(
        on ? tickBranch(dashboardPeople, ids) : untickBranch(dashboardPeople, ids, me, peopleOptions.map(person => person.value))
    );
    const toggleDashboardPerson = (id: string) => setDashboardPeople(togglePerson(dashboardPeople, id, me, peopleOptions.map(person => person.value)));

    // Sales Visits → "List | By rep" (repBreakdown.ts), for anyone with the
    // People filter. By rep counts the lists already loaded, so its totals are
    // the tiles'. Opening it on Me widens to My team (one row says nothing);
    // a rep's row opens their work in the list.
    const setVisitsView = (view: 'list' | 'byRep') => {
        if (view === 'byRep' && isJustMe(dashboardPeople, me)) setDashboardPeople(MY_TEAM);
        setVisitsViewRaw(view);
    };
    const showRepWork = (id: string) => {
        setDashboardPeople([id]);
        setVisitsViewRaw('list');
    };
    const peopleValueKey = dashboardPeople.join(',');
    // Until By rep's follow-up list for this query has come, it shows its loading line, not zeros.
    const followUpListReady = followUpListFor === dashboardLocationParam;
    const repRows = React.useMemo(() => (canPickPeople && followUpListReady ? repBreakdown({
        visits: dashboardVisits,
        resources: dashboardResources,
        // What Dashboard → Follow-ups lists for the range (by due date) under its Status / Due.
        followUps: withFilters(followUpsInView(dashboardFollowups, { range: dashboardTimeRange as FollowUpRange, from: rangeFrom, to: rangeTo }, todayISO()), followUpFilters, todayISO()),
        schedules: teamCalendar ? allSchedules : [],
        people: peopleOptions,
        selection: dashboardPeople,
        location: dashboardLocation || '',
        me,
        today: new Date().toLocaleDateString('en-CA'),
        marks: canSeeLocations ? visitMarks : {}
    }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dashboardPeople is rebuilt each render; its key is what changes
    [canPickPeople, followUpListReady, dashboardVisits, dashboardResources, dashboardFollowups, followUpFilters, dashboardTimeRange, rangeFrom, rangeTo, teamCalendar, allSchedules, peopleOptions, peopleValueKey, dashboardLocation, me, canSeeLocations, visitMarks]);

    // The dashboard's Sales Visits list is its own copy (fetchDashboardData), so a
    // saved visit is put in it too, tagged _saving until the server confirms.
    // `insert` false only updates a row that is already there (an edit).
    const patchDashboardVisit = (visit: Loose | null | undefined, insert = true) => {
        if (!visit?._id) return;
        setDashboardVisits((prev: Loose[]) => {
            const has = prev.some(v => v._id === visit._id);
            if (has) return prev.map(v => (v._id === visit._id ? { ...v, ...visit } : v));
            // A new visit is the viewer's own: only shown when they're in view.
            return insert && includesPerson(dashboardPeople, String(visit.createdBy || me)) ? [visit, ...prev] : prev;
        });
    };
    const removeDashboardVisit = (visitId: string) => setDashboardVisits(prev => prev.filter(v => v._id !== visitId));

    const handleExportVisits = async (customVisits?: unknown) => {
        const XLSX = await import('xlsx');
        // Only ever a list: the Excel button used to pass its click event in
        // here (onClick={handleExportVisits}), and `event.map` threw.
        const visits = Array.isArray(customVisits) ? customVisits : memoizedFilteredVisits;
        // Where each visit was logged: only for people who may see it, and only the readings the server allows.
        const marks = canSeeLocations ? await fetchVisitLocations(visits.filter((v) => v && !v._saving).map((v) => String(v._id))) : undefined;
        const data = visitExportRows(visits, marks);

        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.json_to_sheet(data);
        XLSX.utils.book_append_sheet(wb, ws, "Sales Visits");
        XLSX.writeFile(wb, "Sales_Visits.xlsx");
    };

    // Resources → ⋯ → Export this view: the rows on screen (filters and search applied).
    const handleExportResources = async (rows: Loose[] = memoizedFilteredResources, fileName = 'Resources.xlsx') => {
        const XLSX = await import('xlsx');
        const wb = XLSX.utils.book_new();
        // Where each was logged: only for people who may see it, and only the readings the server allows.
        const marks = canSeeLocations ? await fetchResourceLocations(rows.map((r) => String(r._id))) : undefined;
        const ws = XLSX.utils.json_to_sheet(resourceExportRows(rows, marks));
        XLSX.utils.book_append_sheet(wb, ws, 'Resources');
        XLSX.writeFile(wb, fileName);
    };

    // Resources → ⋯ → Export all resources: every date and location this login may see (the server scopes it).
    const handleExportAllResources = async () => {
        try {
            const localDateStr = new Date().toLocaleDateString('en-CA');
            const res = await authFetch(`${API_URL}/api/dashboard/resources?timeRange=all&localDate=${localDateStr}`);
            if (!res.ok) throw new Error(`The server answered ${res.status}`);
            const rows = await res.json();
            await handleExportResources(Array.isArray(rows) ? rows : [], 'All_Resources.xlsx');
        } catch (error) {
            console.error('Export all resources failed:', error);
            alert(`Couldn't export all resources: ${(error as Error).message}. Try again in a moment.`);
        }
    };

    return {
        dashboardErrors,
        retryDashboard: () => Promise.all([fetchDashboardStats(), fetchDashboardData(), fetchSchedules()]),
        dashboardTimeRange,
        rangeFrom,
        rangeTo,
        setDashboardRange,
        dashboardLocationOptions,
        dashboardLocation,
        canPickPeople,
        peopleOptions,
        dashboardPeople,
        setDashboardPeople,
        toggleDashboardPerson,
        showWhoLogged: canPickPeople && showsWhoLogged(dashboardPeople, me),
        resetDashboardPeople: () => setDashboardPeople(peopleDefault(me)),
        showMyTeam: () => setDashboardPeople(MY_TEAM),
        visitsView: canPickPeople ? visitsView : 'list' as const,
        canSeeLocations,
        whereFilter,
        setWhereFilter: (value: WhereFilter) => { setWhereFilterRaw(value); setCurrentVisitsPage(1); },
        setVisitsView,
        showRepWork,
        repRows,
        /** By rep is waiting for its follow-up list. */
        repRowsLoading: followUpListWanted && !followUpListReady,
        teamCalendar,
        calendarViewing,
        calendarIncludesMe,
        dashboardSearchTerm,
        setDashboardSearchTerm,
        activeDashboardTab,
        setActiveDashboardTab,
        dashboardScope: dashboardLocationParam,
        dashboardDataVersion,
        todayScheduleCount,
        stats,
        statsLoading,
        followUpPanel,
        followUpFilters,
        setFollowUpFilters,
        allSchedules,
        fetchDashboardStats,
        fetchDashboardData,
        refreshVisits,
        dashboardTableLoading,
        fetchSchedules,
        canAddVisits,
        memoizedFilteredVisits,
        memoizedFilteredResources,
        currentVisitsPage,
        setCurrentVisitsPage,
        currentFollowUpPage,
        setCurrentFollowUpPage,
        currentResourcesPage,
        setCurrentResourcesPage,
        visitsPerPage,
        pagedDashboardVisits,
        handleVisitsPerPageChange,
        handleDashboardLocationChange,
        setBranchPeople,
        patchDashboardVisit,
        removeDashboardVisit,
        handleExportVisits,
        handleExportResources,
        handleExportAllResources,
    };
}

/** What the hook returns, for the dashboard's page to take as one prop. */
export type DashboardData = ReturnType<typeof useDashboardData>;
