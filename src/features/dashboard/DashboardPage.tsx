import { useCallback, useEffect, useState } from 'react';
import ErrorBoundary from '../../components/shared/ErrorBoundary';
import DashboardHeader from './DashboardHeader';
import DashboardStats, { RangeFilterGroup } from './components/DashboardStats';
import DashboardAddButton from './components/DashboardAddButton';
import CustomerFinder from './components/CustomerFinder';
import { canViewCustomerProfile, canViewCustomers } from '../../utils/customerAccess';
import type { CustomerOption } from '../../utils/customerOptions';
import { CalendarPanel } from './calendar';
import { VisitsPanel } from './visits';
import { FollowUpsPanel } from './followUps';
import { ResourcesPanel } from './resources';
import type { DashboardData } from './useDashboardData';
import type { PeopleFilter } from '../../components/shared/people/PeopleField';
import { branchesOf, isJustMe, peopleSummary } from './dashboardPeople';
import type { Loose } from '../../types/records';
import type { FollowUpRange } from '../../utils/followUpList';

export type DashboardPageProps = {
    /** The dashboard's data (useDashboardData). */
    data: DashboardData;
    currentUser: Loose | null;
    currentUserId: string | null;
    /** The Customers tab's first page — names for the Today panel. */
    customers: Loose[];
    customerSelection: Loose[];
    customerOptions: Loose[];
    isDropdownLoading: boolean;
    /** A tab's own loading view while its code loads. */
    fallback: React.ReactNode;
    /** The menu button shows when the side nav is closed or on a phone. */
    showMenuButton: boolean;
    onOpenSidebar: () => void;
    /** The visit or resource being opened for Edit / View (its buttons wait). */
    loadingVisitId: string | null;
    loadingResourceId: string | null;
    onOpenCalendarSync: () => void;
    onAddVisit: () => void;
    onAddResource: () => void;
    /** The same two forms started on a given customer (a Calendar stop's ⋯ menu). */
    onAddVisitFor: (customer: { _id: string; company: string }) => void;
    onAddResourceFor: (customer: { _id: string; company: string }) => void;
    onViewVisit: (visit: Loose) => void;
    onEditVisit: (visit: Loose) => void;
    onDeleteVisit: (visitId: string, customerId?: string | null) => void;
    onOpenVisitCard: (visit: Loose) => void;
    onViewResource: (resource: Loose) => void;
    onEditResource: (resource: Loose) => void;
    onDeleteResource: (resourceId: string, customerId?: string | null) => void;
    onOpenGallery: (images: string[], index: number) => void;
    /** A customer's profile (the page leaves the dashboard). */
    onOpenCustomer: (customerId: string) => void;
    /** The planner picked a customer. */
    onSelectCustomer: (customer: Loose) => void;
    /** A customer's profile asked to plan a visit: open the Calendar's add form on them (once; `onPlanRequestTaken` clears it). */
    planRequest?: string | null;
    onPlanRequestTaken?: () => void;
    /** Find a customer's "Add customer" when nothing matches (the form, the name filled in); absent without Add customer. */
    onAddCustomer?: (company: string) => void;
    /** The Leads tab is the Customers module's partner sheet. */
    renderLeads: () => React.ReactNode;
};

/**
 * The Sales dashboard: header, the four tiles and the tab the tiles pick —
 * Sales Visits, Resources, Follow-up or Calendar (MIGRATION_NOTES.md §4,
 * step A6). The tabs are modules of their own; this page only wires them to
 * the dashboard's data and hands changes back as callbacks.
 */
export default function DashboardPage({
    data, currentUser, currentUserId, customers, customerSelection, customerOptions, isDropdownLoading, fallback, showMenuButton,
    onOpenSidebar, loadingVisitId, loadingResourceId, onOpenCalendarSync, onAddVisit, onAddResource, onAddVisitFor, onAddResourceFor, onViewVisit, onEditVisit, onDeleteVisit,
    onOpenVisitCard, onViewResource, onEditResource, onDeleteResource, onOpenGallery, onOpenCustomer,
    onSelectCustomer, onAddCustomer, renderLeads, planRequest = null, onPlanRequestTaken
}: DashboardPageProps) {
    const tab = data.activeDashboardTab;
    // Find a customer (the header's 🔍 and Ctrl / ⌘ K): anyone who can view customers.
    const canFind = canViewCustomers(currentUser);
    const [finding, setFinding] = useState(false);
    const closeFinding = useCallback(() => setFinding(false), []);
    useEffect(() => {
        if (!canFind) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
            // Not over a form or another pop-up: it would open underneath.
            if (document.querySelector('[aria-modal="true"]')) return;
            e.preventDefault();
            setFinding(true);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [canFind]);
    // The full profile, as the Customers list opens it; without Full profile, the basic card.
    const openFound = (customer: CustomerOption) => {
        setFinding(false);
        if (canViewCustomerProfile(currentUser)) onOpenCustomer(String(customer.value));
        else onOpenVisitCard({ customerId: customer.value, company: customer.label, contactName: customer.contact });
    };
    // Where Resources / Follow-ups put their Filters and ⋯ (the header's slot).
    const [toolSlot, setToolSlot] = useState<HTMLElement | null>(null);
    // "Schedule activity" from the + on another tab opens the Calendar, then its form.
    const [scheduleRequest, setScheduleRequest] = useState<boolean | { customerId: string }>(false);
    const rangeGroup = <RangeFilterGroup value={data.dashboardTimeRange} from={data.rangeFrom} to={data.rangeTo} onChange={data.setDashboardRange} />;
    const scheduleActivity = data.calendarIncludesMe ? () => {
        setScheduleRequest(true);
        if (tab !== 'planner') data.setActiveDashboardTab('planner');
    } : undefined;
    // Visits due → Plan visit: the Calendar's add form, on that customer.
    const planVisit = (customerId: string) => {
        setScheduleRequest({ customerId });
        if (tab !== 'planner') data.setActiveDashboardTab('planner');
    };
    // Customer profile → Details → Plan visit: the same form, reached from the other side. The dashboard mounts fresh,
    // so the request waits in the page until it is here, and is used once.
    const { calendarIncludesMe, setActiveDashboardTab } = data;
    useEffect(() => {
        if (!planRequest) return;
        if (calendarIncludesMe) {
            setScheduleRequest({ customerId: planRequest });
            setActiveDashboardTab('planner');
        }
        onPlanRequestTaken?.();
    }, [planRequest, calendarIncludesMe, setActiveDashboardTab, onPlanRequestTaken]);
    // Each part names itself once ("summary totals, follow-ups and calendar"), never twice (ISS-REL-01's message).
    const failed = [...new Set(Object.values(data.dashboardErrors || {}).filter(Boolean) as string[])];
    const failedWords = failed.length > 1 ? `${failed.slice(0, -1).join(', ')} and ${failed[failed.length - 1]}` : failed.join('');
    const loadFailed = failed.length > 0;
    // The People filter, the same in the header (Sales Visits), Follow-up and Resources.
    const me = String(currentUserId || '');
    const people: PeopleFilter | null = data.canPickPeople ? {
        options: data.peopleOptions,
        value: data.dashboardPeople,
        me,
        onChange: data.setDashboardPeople,
        onToggle: data.toggleDashboardPerson,
        onBranch: data.setBranchPeople,
        active: !isJustMe(data.dashboardPeople, me),
        onReset: data.resetDashboardPeople,
        summary: peopleSummary(data.dashboardPeople, me, (id) => data.peopleOptions.find((o) => o.value === id)?.label, branchesOf(data.peopleOptions))
    } : null;
    return (
        <ErrorBoundary key="dashboard-view">
            <div className="sales-dashboard-v2">
                {/* No skeleton gated on `loading` here: that flag is the Customers
                    list, which the dashboard doesn't render from (it has its own
                    /api/dashboard/* data, and its tables show "Loading…" until that
                    lands — see dashboardTableLoading). Waiting on it left the main
                    area blank for ~2s after login, after the dashboard data had arrived. */}
                <>
                    <DashboardHeader
                        activeTab={tab}
                        timeRange={data.dashboardTimeRange}
                        rangeFrom={data.rangeFrom}
                        rangeTo={data.rangeTo}
                        onTimeRangeChange={data.setDashboardRange}
                        locationOptions={data.dashboardLocationOptions}
                        location={data.dashboardLocation}
                        onLocationChange={data.handleDashboardLocationChange}
                        currentUser={currentUser}
                        people={people}
                        visitsView={data.canPickPeople ? { value: data.visitsView, onChange: data.setVisitsView } : null}
                        where={data.canSeeLocations ? { value: data.whereFilter, onChange: data.setWhereFilter } : null}
                        showPeopleOnCalendar={data.teamCalendar}
                        showMenuButton={showMenuButton}
                        onOpenSidebar={onOpenSidebar}
                        onExportVisits={() => data.handleExportVisits()}
                        onOpenCalendarSync={onOpenCalendarSync}
                        finder={canFind ? (
                            <CustomerFinder
                                open={finding}
                                onOpen={() => setFinding(true)}
                                userId={currentUserId}
                                onClose={closeFinding}
                                onPick={openFound}
                                onAddCustomer={onAddCustomer ? (company) => { setFinding(false); onAddCustomer(company); } : undefined}
                            />
                        ) : null}
                        onToolSlot={setToolSlot}
                    />

                    {loadFailed && (
                        <div className="dfx-load-error" role="alert">
                            <div><strong>Couldn’t load {failedWords}.</strong><span>Your filters are kept. Retry to load the current view.</span></div>
                            <button type="button" className="dfx-retry" onClick={() => { void data.retryDashboard(); }}>Retry</button>
                        </div>
                    )}
                    {!loadFailed && <>
                    <DashboardStats
                        stats={data.stats}
                        statsLoading={data.statsLoading}
                        dashboardTimeRange={data.dashboardTimeRange}
                        rangeFrom={data.rangeFrom}
                        rangeTo={data.rangeTo}
                        activeDashboardTab={tab}
                        setActiveDashboardTab={data.setActiveDashboardTab}
                        todayScheduleCount={data.todayScheduleCount}
                        followUpFilters={data.followUpFilters}
                    />

                    {tab === 'planner' && (
                        <CalendarPanel
                            customerSelection={customerSelection}
                            customerOptions={customerOptions}
                            isDropdownLoading={isDropdownLoading}
                            currentUserId={currentUserId}
                            fallback={fallback}
                            onSelectCustomer={onSelectCustomer}
                            onViewDetails={(c) => onOpenVisitCard({ customerId: c.customerId, company: c.company })}
                            onAddVisit={data.canAddVisits ? onAddVisitFor : undefined}
                            onAddResource={data.canAddVisits ? onAddResourceFor : undefined}
                            onScheduleChange={data.fetchSchedules}
                            viewing={data.calendarViewing}
                            includesMe={data.calendarIncludesMe}
                            justMe={!data.calendarViewing}
                            scheduleRequest={scheduleRequest}
                            onScheduleRequestTaken={() => setScheduleRequest(false)}
                        />
                    )}

                    {tab === 'visits' && (
                        <VisitsPanel
                            pagedVisits={data.pagedDashboardVisits}
                            totalCount={data.memoizedFilteredVisits.length}
                            searchTerm={data.dashboardSearchTerm}
                            onSearchChange={(value) => { data.setDashboardSearchTerm(value); data.setCurrentVisitsPage(1); }}
                            page={data.currentVisitsPage}
                            rowsPerPage={data.visitsPerPage}
                            onPageChange={data.setCurrentVisitsPage}
                            onRowsPerPageChange={data.handleVisitsPerPageChange}
                            tableLoading={data.dashboardTableLoading}
                            busyVisitId={loadingVisitId}
                            currentUser={currentUser}
                            currentUserId={currentUserId}
                            customers={customers}
                            schedules={data.allSchedules}
                            followUpPanel={data.followUpPanel}
                            followUpCount={data.stats.followUp}
                            periodCount={data.stats.visits}
                            showWhoLogged={data.showWhoLogged}
                            byRep={data.canPickPeople ? {
                                view: data.visitsView,
                                onViewChange: data.setVisitsView,
                                rows: data.repRows,
                                loading: data.repRowsLoading,
                                showToday: data.teamCalendar,
                                showOnSite: data.canSeeLocations,
                                onPick: data.showRepWork
                            } : null}
                            onOpenTab={data.setActiveDashboardTab}
                            people={data.dashboardPeople}
                            visitsDueKey={data.dashboardDataVersion}
                            onPlanVisit={planVisit}
                            onOpenVisitCard={onOpenVisitCard}
                            onAddVisitFor={data.canAddVisits ? onAddVisitFor : undefined}
                            onAddResourceFor={data.canAddVisits ? onAddResourceFor : undefined}
                            onEditVisit={onEditVisit}
                            onDeleteVisit={onDeleteVisit}
                            onOpenGallery={onOpenGallery}
                            onOpenCustomer={onOpenCustomer}
                        />
                    )}

                    {tab === 'followups' && (
                        <FollowUpsPanel
                            scope={data.dashboardScope}
                            range={{ range: data.dashboardTimeRange as FollowUpRange, from: data.rangeFrom, to: data.rangeTo }}
                            filters={data.followUpFilters}
                            onFiltersChange={data.setFollowUpFilters}
                            refreshKey={data.dashboardDataVersion}
                            onChanged={() => { data.fetchDashboardStats(); }}
                            page={data.currentFollowUpPage}
                            rowsPerPage={data.visitsPerPage}
                            onPageChange={data.setCurrentFollowUpPage}
                            onRowsPerPageChange={data.handleVisitsPerPageChange}
                            locationOptions={data.dashboardLocationOptions}
                            location={data.dashboardLocation}
                            onLocationChange={data.handleDashboardLocationChange}
                            currentUser={currentUser}
                            currentUserId={currentUserId}
                            people={people}
                            toolSlot={toolSlot}
                            rangeGroup={rangeGroup}
                            rangeActive={data.dashboardTimeRange === 'all' || data.dashboardTimeRange === 'custom'}
                            showWhoLogged={data.showWhoLogged}
                            onViewVisit={onViewVisit}
                            onEditVisit={onEditVisit}
                            onOpenCustomer={onOpenCustomer}
                        />
                    )}

                    {tab === 'leads' && renderLeads()}

                    {tab === 'resources' && (
                        <ResourcesPanel
                            rows={data.memoizedFilteredResources}
                            tableLoading={data.dashboardTableLoading}
                            page={data.currentResourcesPage}
                            rowsPerPage={data.visitsPerPage}
                            onPageChange={data.setCurrentResourcesPage}
                            onRowsPerPageChange={data.handleVisitsPerPageChange}
                            searchTerm={data.dashboardSearchTerm}
                            onSearchChange={(value) => { data.setDashboardSearchTerm(value); data.setCurrentResourcesPage(1); }}
                            locationOptions={data.dashboardLocationOptions}
                            location={data.dashboardLocation}
                            onLocationChange={data.handleDashboardLocationChange}
                            people={people}
                            currentUser={currentUser}
                            currentUserId={currentUserId}
                            loadingResourceId={loadingResourceId}
                            onViewResource={onViewResource}
                            onEditResource={onEditResource}
                            onDeleteResource={onDeleteResource}
                            toolSlot={toolSlot}
                            rangeGroup={rangeGroup}
                            rangeActive={data.dashboardTimeRange === 'all' || data.dashboardTimeRange === 'custom'}
                            periodCount={data.stats.resources}
                            onExportView={(rows) => data.handleExportResources(rows)}
                            onExportAll={data.handleExportAllResources}
                        />
                    )}
                    </>}
                </>
                <DashboardAddButton
                    onAddVisit={data.canAddVisits ? onAddVisit : undefined}
                    onAddResource={data.canAddVisits ? onAddResource : undefined}
                    onScheduleActivity={scheduleActivity}
                />
            </div>
        </ErrorBoundary>
    );
}
