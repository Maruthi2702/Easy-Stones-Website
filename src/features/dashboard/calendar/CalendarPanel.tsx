import { Suspense, useState } from 'react';
import { lazyRetry } from '../../../utils/lazyRetry';
import type { Loose } from '../../../types/records';
import DashboardSearch from '../../../components/shared/DashboardSearch';

const SalesPlannerTab = lazyRetry(() => import('../../salesPlanner/SalesPlannerTab'));

export type CalendarPanelProps = {
    customerSelection: Loose[];
    customerOptions: Loose[];
    isDropdownLoading: boolean;
    currentUserId: string | null;
    fallback: React.ReactNode;
    onSelectCustomer: (customer: Loose) => void;
    /** A stop's ⋯ → View details: the customer's basic card. */
    onViewDetails: (customer: { customerId: string; company: string }) => void;
    /** A stop's ⋯ → Add visit / Add resource on its customer (absent when the login can't add them). */
    onAddVisit?: (customer: { _id: string; company: string }) => void;
    onAddResource?: (customer: { _id: string; company: string }) => void;
    /** A stop was added, moved or removed: the tiles' counts reload. */
    onScheduleChange: () => void;
    /** The team calendar, from the People filter (SalesPlannerTab's props of the same names). */
    viewing: string;
    includesMe: boolean;
    justMe: boolean;
    /** The + asked for "Schedule activity": open the form once, then say so. */
    scheduleRequest?: boolean | { customerId: string };
    onScheduleRequestTaken?: () => void;
};

/** Dashboard → Calendar: the sales planner. */
export default function CalendarPanel({ customerSelection, customerOptions, isDropdownLoading, currentUserId, fallback, onSelectCustomer, onViewDetails, onAddVisit, onAddResource, onScheduleChange, viewing, includesMe, justMe, scheduleRequest = false, onScheduleRequestTaken }: CalendarPanelProps) {
    // The dashboard's one search box: shows only the stops whose customer matches.
    const [search, setSearch] = useState('');
    return (
        <div className="planner-dashboard-container">
            <Suspense fallback={fallback}>
            <SalesPlannerTab
                customerSelection={customerSelection}
                customerOptions={customerOptions}
                isDropdownLoading={isDropdownLoading}
                currentUserId={currentUserId}
                onSelectCustomer={onSelectCustomer}
                onViewDetails={onViewDetails}
                onAddVisit={onAddVisit}
                onAddResource={onAddResource}
                onScheduleChange={onScheduleChange}
                viewing={viewing}
                includesMe={includesMe}
                justMe={justMe}
                search={search}
                searchBox={<DashboardSearch value={search} onChange={setSearch} label="Search the calendar" />}
                openAdd={scheduleRequest}
                onOpenAddTaken={onScheduleRequestTaken}
            />
            </Suspense>
        </div>
    );
}
