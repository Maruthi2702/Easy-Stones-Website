import { useRef, useState } from 'react';
import Pagination from '../../../components/shared/Pagination';
import { canModifyVisit, canDeleteVisit } from '../../../utils/visitAccess';
import { canViewGoals } from '../../../utils/salesGoals';
import GoalsView from '../goals/GoalsView';
import { useMyTeam } from '../../../api/myTeam';
import DashboardAside from '../components/DashboardAside';
import VisitsDuePanel from '../visitsDue/VisitsDuePanel';
import { useVisitsDue } from '../../../api/visitCadence';
import DashboardSearch from '../../../components/shared/DashboardSearch';
import VisitsFocusList from '../components/VisitsFocusList';
import RepBreakdownTable from '../components/RepBreakdownTable';
import type { RepRow } from '../repBreakdown';
import type { Loose } from '../../../types/records';
import { useVisitTypes } from '../../../api/typeLists';
import { scrollListTop } from '../scrollListTop';

export type VisitsPanelProps = {
    /** This page of the filtered visits. */
    pagedVisits: Loose[];
    /** How many visits match the filters (all pages). */
    totalCount: number;
    searchTerm: string;
    onSearchChange: (value: string) => void;
    page: number;
    rowsPerPage: number;
    onPageChange: (page: number) => void;
    onRowsPerPageChange: (rows: number) => void;
    tableLoading: boolean;
    /** The visit being opened for Edit (its row's button waits). */
    busyVisitId: string | null;
    currentUser: Loose | null;
    currentUserId: string | null;
    /** Names for the Today panel's calendar stops. */
    customers: Loose[];
    schedules: Loose[];
    followUpPanel: Loose[];
    followUpCount: number;
    /** Visits in the period before the search (the tile's number), for "2 of 17". */
    periodCount?: number;
    /** More than the viewer is in view (the People filter): rows say who logged them. */
    showWhoLogged: boolean;
    /** "List | By rep": null hides the switch (they only see their own). */
    byRep: { view: 'list' | 'byRep'; onViewChange: (v: 'list' | 'byRep') => void; rows: RepRow[]; loading?: boolean; showToday?: boolean; showOnSite?: boolean; onPick: (id: string) => void } | null;
    onOpenTab: (tab: 'planner' | 'followups') => void;
    /** The People filter's ids ([] = My team): whose customers the Visits due panel lists. */
    people: string[];
    /** Changes whenever the dashboard's data reloads, so Visits due asks again. */
    visitsDueKey: number;
    /** Visits due → Plan visit: the Calendar's add form, on this customer. */
    onPlanVisit: (customerId: string) => void;
    onOpenVisitCard: (visit: Loose) => void;
    /** The Today panel's stop menu → Add visit / Add resource on that customer (absent when the login can't add them). */
    onAddVisitFor?: (customer: { _id: string; company: string }) => void;
    onAddResourceFor?: (customer: { _id: string; company: string }) => void;
    onEditVisit: (visit: Loose) => void;
    onDeleteVisit: (visitId: string, customerId?: string | null) => void;
    onOpenGallery: (images: string[], index: number) => void;
    /** A customer's profile (also leaves the dashboard). */
    onOpenCustomer: (customerId: string) => void;
};

/** Dashboard → Sales Visits: the Focus board (visit list with pager) and its Today / Follow-ups panels. */
export default function VisitsPanel({
    pagedVisits, totalCount, searchTerm, onSearchChange, page, rowsPerPage, onPageChange, onRowsPerPageChange, tableLoading, busyVisitId,
    currentUser, currentUserId, customers, schedules, followUpPanel, followUpCount, periodCount, showWhoLogged, byRep, onOpenTab, people, visitsDueKey, onPlanVisit, onOpenVisitCard, onAddVisitFor, onAddResourceFor, onEditVisit, onDeleteVisit,
    onOpenGallery, onOpenCustomer
}: VisitsPanelProps) {
    const team = useMyTeam(currentUser, currentUserId);
    // Rows show the label managers set (Admin → Visit Types), not the stored name (ISS-UX-05).
    const visitTypes = useVisitTypes();
    const typeLabel = (name: string) => visitTypes.byName(name)?.label || name;
    // The pager brings the list's top back into view inside the dashboard's own scroll box (ISS-UX-02).
    const sectionRef = useRef<HTMLDivElement>(null);
    const showingByRep = byRep?.view === 'byRep';
    // Visits | Goals (2026-11-25): for anyone with View goals (their own), Team goals or Set goals. Opens on Visits, as before.
    const goalsEnabled = canViewGoals(currentUser);
    const [section, setSection] = useState<'visits' | 'goals'>('visits');
    const showingGoals = goalsEnabled && section === 'goals';
    // The Goals card's year stepper and ⋯ are drawn by GoalsView into this spot, beside the Visits | Goals switch.
    const [goalsTools, setGoalsTools] = useState<HTMLDivElement | null>(null);
    // By rep's "Due visits" column: this week's list for the people in the table (only real staff ids).
    const dueIds = showingByRep && byRep ? byRep.rows.map((r) => r.id).filter((id) => /^[0-9a-f]{24}$/i.test(id)).join(',') : '';
    const dueVisits = useVisitsDue(dueIds, Boolean(dueIds), visitsDueKey);
    const dueByPerson = dueVisits.data ? new Map(dueVisits.data.people.map((w) => [w.id, { done: w.summary.done, target: w.summary.target, overdue: w.summary.overdue, onLeave: w.onLeave }])) : undefined;
    return (
        <div className={`dfx-board${showingGoals ? ' dfx-board--goals' : ''}`}>
        <div className="visits-table-section" ref={sectionRef}>
            {/* Title on the left, the dashboard's search box on the right (every tab). */}
            <div className="section-header dfx-tab-head">
                <div className="dfx-tab-title">
                    {/* With the Visits | Goals switch the switch is the title (owner, 2026-12-04); without it the title stays. */}
                    {!goalsEnabled && <h2>Sales Visits</h2>}
                    {goalsEnabled && (
                        <div className="dfx-range" role="group" aria-label="Show">
                            <button type="button" aria-pressed={!showingGoals} className={!showingGoals ? 'is-on' : ''} onClick={() => setSection('visits')}>Visits</button>
                            <button type="button" aria-pressed={showingGoals} className={showingGoals ? 'is-on' : ''} onClick={() => setSection('goals')}>Goals</button>
                        </div>
                    )}
                </div>
                {showingGoals && <div className="dfx-tab-tools gl-tools" ref={setGoalsTools} />}
                {!showingByRep && !showingGoals && (
                    <DashboardSearch
                        value={searchTerm}
                        onChange={onSearchChange}
                        label="Search visits"
                        count={searchTerm ? `${totalCount} of ${Math.max(periodCount ?? totalCount, totalCount)}` : null}
                    />
                )}
            </div>

            {showingGoals ? (
                <GoalsView toolsSlot={goalsTools} />
            ) : showingByRep && byRep ? (
                <RepBreakdownTable rows={byRep.rows} loading={tableLoading || Boolean(byRep.loading)} showToday={byRep.showToday} showOnSite={byRep.showOnSite} onPick={byRep.onPick} dueVisits={dueByPerson} />
            ) : (
            <>

            <VisitsFocusList
                visits={pagedVisits}
                canModify={(visit) => canModifyVisit({ ...currentUser, id: currentUserId }, visit, team)}
                canDelete={(visit) => canDeleteVisit({ ...currentUser, id: currentUserId }, visit, team)}
                canOpenCustomer={currentUser?.permissions?.includes('view_customers')}
                showWhoLogged={showWhoLogged}
                loading={tableLoading}
                busyVisitId={busyVisitId}
                onOpenCustomer={onOpenVisitCard}
                onEdit={onEditVisit}
                onDelete={(visit) => onDeleteVisit(visit._id, visit.customerId)}
                onOpenGallery={onOpenGallery}
                typeLabel={typeLabel}
                emptyMessage={searchTerm ? (
                    <span className="dfx-empty-search">
                        No visits match “{searchTerm}”.{' '}
                        <button type="button" className="dfx-link" onClick={() => onSearchChange('')}>Clear search</button>
                    </span>
                ) : undefined}
            />

            {/* Pagination Controls */}
            <Pagination
                 currentPage={page}
                 totalPages={Math.ceil(totalCount / rowsPerPage)}
                 onPageChange={(p) => { onPageChange(p); scrollListTop(sectionRef.current); }}
                 rowsPerPage={rowsPerPage}
                 onRowsPerPageChange={onRowsPerPageChange}
                 totalCount={totalCount}
             />
            </>
            )}
        </div>
        <DashboardAside
            schedules={schedules}
            customerName={(sch) => {
                const id = sch.customerId?._id || sch.customerId;
                const c = customers.find(x => String(x._id) === String(id));
                const src = c || sch.customerId || {};
                return src.company || src.contactName || '';
            }}
            followUps={followUpPanel}
            showWhoLogged={showWhoLogged}
            followUpCount={followUpCount}
            onOpenPlanner={() => onOpenTab('planner')}
            onOpenFollowUps={() => onOpenTab('followups')}
            onOpenCustomerById={onOpenCustomer}
            onViewDetailsById={(customerId, company) => onOpenVisitCard({ customerId, company })}
            onAddVisitFor={onAddVisitFor}
            onAddResourceFor={onAddResourceFor}
            visitsDue={(
                <VisitsDuePanel
                    people={people}
                    refreshKey={visitsDueKey}
                    onPlanVisit={onPlanVisit}
                    onViewDetails={(customerId, company) => onOpenVisitCard({ customerId, company })}
                />
            )}
            onOpenCustomer={(f) => {
                if (!f.customerId) return;
                                onOpenCustomer(f.customerId);
            }}
        />
        </div>
    );
}
