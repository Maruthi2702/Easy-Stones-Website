import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { toCustomerOptions, type CustomerOption } from '../../utils/customerOptions';
import type { Loose } from '../../types/records';
import useSalesPlannerData from './useSalesPlannerData';
import type { PlannerItem } from './plannerSchedule';
import useActivityEditor from './useActivityEditor';
import useEdgeFlip from './useEdgeFlip';
import useMoveStop from './useMoveStop';
import OptimizeRouteDialog from './components/OptimizeRouteDialog';
import { ACTIVITY_COLORS, daySummary, activityColor, customerName, dayKey, isCurrentPeriod, isSameDay, relativeDayLabel, shortDayTitle, timeLabel, titleFor } from './salesPlanner';
import PlannerToolbar from './components/PlannerToolbar';
import DayColumn from './components/DayColumn';
import WeekendRail from './components/WeekendRail';
import MonthGrid from './components/MonthGrid';
import ActivityDialog from './components/ActivityDialog';
import DeleteActivityDialog from './components/DeleteActivityDialog';
import useIsPhone from '../../components/shared/form/useIsPhone';
import './SalesPlannerWeek.css';
import './SalesPlannerMobile.css';

/**
 * The sales planner.
 *
 * The working week is Monday to Friday and those five days get the full width —
 * squeezing in two days nobody books was costing the readability of the five
 * that are. But a weekend booking is still real: it comes in from the calendar
 * sync, or somebody agrees to a Saturday walkthrough. So Saturday and Sunday sit
 * in a slim rail beside the week rather than being dropped, which is what the
 * old Mon-Fri loop did — silently, with no way to tell from the screen that
 * anything was missing.
 *
 * Every day carries its own + button. Booking Wednesday should not mean opening
 * a form and re-picking a date the calendar already knew. The same goes for
 * moving one: a stop can be dragged onto another day, which is the same edit
 * with the calendar as the input rather than a date field inside a modal.
 *
 * The schedule itself is not held here — it lives in ./plannerSchedule,
 * because the dashboard unmounts this component every time another tab is
 * shown. See that module for what survives the unmount and how a change made
 * elsewhere finds its way onto this screen.
 *
 * The parts: useSalesPlannerData (the day, view and schedule on screen),
 * useActivityEditor (the add / edit form and the delete check), useEdgeFlip and
 * useMoveStop (moving a stop by mouse, finger or keyboard), the pure rules in
 * salesPlanner.ts, and the views in components/.
 */

export type SalesPlannerTabProps = {
    customerSelection?: Loose[]; customerOptions?: Loose[];
    onSelectCustomer?: (customer: Loose) => void; onViewDetails?: (customer: { customerId: string; company: string }) => void;
    /** A stop's menu → Add visit / Add resource on its customer; left out for a login that can't add them. */
    onAddVisit?: (customer: { _id: string; company: string }) => void; onAddResource?: (customer: { _id: string; company: string }) => void; onScheduleChange?: () => void;
    isDropdownLoading?: boolean; currentUserId?: string | null;
    /**
     * The team calendar (the dashboard's People filter, src/utils/teamScope.ts):
     * `viewing` is '' for your own calendar or the query for whose to show;
     * `includesMe` whether yours is among them (Add needs it); `justMe`
     * whether it's yours alone (moving a stop needs it). Others' stops are
     * read only and say whose they are.
     */
    viewing?: string; includesMe?: boolean; justMe?: boolean;
    /**
     * The dashboard's search box (rendered by the dashboard, placed in the toolbar)
     * and what's typed in it: only stops whose customer, type or note match show.
     */
    search?: string; searchBox?: React.ReactNode;
    /** The dashboard's + asked for "Schedule activity": open the form, then call onOpenAddTaken. */
    /** The dashboard asked for the add form: true, or with a customer to start it on (Visits due → Plan visit). */
    openAdd?: boolean | { customerId: string }; onOpenAddTaken?: () => void;
};

/** A stop matches the search by its customer, type or note. */
const matchesSearch = (item: PlannerItem, q: string) => {
    if (!q) return true;
    const text = [customerName(item), item.activityType, item.notes].filter(Boolean).join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
};

const SalesPlannerTab = ({ customerSelection = [], customerOptions = [], onSelectCustomer, onViewDetails, onAddVisit, onAddResource, onScheduleChange, isDropdownLoading, currentUserId = null, viewing = '', includesMe = true, justMe = true, search = '', searchBox = null, openAdd = false, onOpenAddTaken }: SalesPlannerTabProps) => {
    const data = useSalesPlannerData(currentUserId, viewing);
    const { itemsFor: allItemsFor } = data;
    const itemsFor = useCallback((day: Date) => allItemsFor(day).filter((item) => matchesSearch(item, search.trim())), [allItemsFor, search]);
    const { currentDate, setCurrentDate, viewMode, setViewMode, today, weekdays, weekendDays, monthWeeks, todayCount, loading, loadError, refresh, stepPeriod } = data;
    // A phone has Day and Month only: a Week left over from a wider screen shows that day.
    const phone = useIsPhone();
    useEffect(() => { if (phone && viewMode === 'week') setViewMode('day'); }, [phone, viewMode, setViewMode]);
    const editor = useActivityEditor(onScheduleChange);
    const edge = useEdgeFlip(stepPeriod);
    const { edgeDir, scrollRef } = edge;
    const move = useMoveStop({ ...data, edge, onScheduleChange, enabled: justMe });
    const me = String(currentUserId || '');
    // A stop with no userId is from the plain (own) request: yours.
    const isMine = (item: PlannerItem) => !item.userId || String(item.userId) === me;
    const showOwner = !justMe;
    // The schedule form checks a time against your day only, never the team's.
    const ownItemsFor = useMemo(
        () => (justMe ? itemsFor : (day: Date) => itemsFor(day).filter(isMine)),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- isMine reads `me`
        [itemsFor, justMe, me]
    );
    const onAdd = includesMe ? editor.openAdd : undefined;
    // Optimize route: the day's stops that are yours (others' can't be moved) and still on.
    // The toolbar's button optimizes the day on screen; a Week day's route icon, that day.
    const [optimizeDay, setOptimizeDay] = useState<Date | null>(null);
    const optimizeItemsFor = useCallback(
        (day: Date) => itemsFor(day).filter((i) => isMine(i) && i.status !== 'Cancelled'),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- isMine reads `me`
        [itemsFor, me]
    );
    const optimizeItems = useMemo(() => optimizeItemsFor(currentDate), [optimizeItemsFor, currentDate]);
    // The dashboard's + → Schedule activity: open the form once (only if it's your calendar too).
    // Once per request: the form's opener changes every render, so the ref stops a loop.
    const { openAdd: openAddForm } = editor;
    const addHandled = useRef(false);
    useEffect(() => {
        if (!openAdd) { addHandled.current = false; return; }
        if (addHandled.current) return;
        addHandled.current = true;
        if (includesMe) openAddForm(null, typeof openAdd === 'object' ? openAdd.customerId : '');
        onOpenAddTaken?.();
    }, [openAdd, includesMe, openAddForm, onOpenAddTaken]);
    const { drag, ghostRef, announcement, moveError, clearMoveError } = move;

    const effectiveCustomerOptions = useMemo(() => {
        if (customerOptions && customerOptions.length > 0) return customerOptions as CustomerOption[];
        // Same options as every other customer dropdown (customerOptions.js).
        return toCustomerOptions(customerSelection || []);
    }, [customerSelection, customerOptions]);

    const titleLabel = useMemo(() => titleFor(viewMode, currentDate), [viewMode, currentDate]);

    // Month view on a phone: the line under the title ("18 stops this month").
    const monthCount = useMemo(
        () => (viewMode === 'month'
            ? monthWeeks.flat().filter((d) => d.getMonth() === currentDate.getMonth()).reduce((n, d) => n + itemsFor(d).length, 0)
            : 0),
        [viewMode, monthWeeks, currentDate, itemsFor]
    );

    const weekendItemCount = weekendDays.reduce((n, d) => n + itemsFor(d).length, 0);
    const weekendHasToday = weekendDays.some(d => isSameDay(d, today));
    const weekendQuiet = weekendItemCount === 0 && !weekendHasToday;

    const cardActions = { move, onSelectCustomer, onViewDetails, onAddVisit, onAddResource, onEdit: editor.openEdit, onDelete: editor.handleDelete, editable: isMine, showOwner };
    const dayProps = { today, loading, onAdd, ...cardActions };

    return (
        <div className="pl-wrap">
            <PlannerToolbar
                viewMode={viewMode}
                currentDate={currentDate}
                titleLabel={titleLabel}
                todayCount={todayCount}
                dayLabel={relativeDayLabel(currentDate, today)}
                dayCount={itemsFor(currentDate).length}
                daySpan={daySummary(itemsFor(currentDate)).span}
                isCurrent={isCurrentPeriod(currentDate, viewMode, today)}
                edgeDir={edgeDir}
                navHoverProps={move.navHoverProps}
                onPrev={() => stepPeriod(-1)}
                onNext={() => stepPeriod(1)}
                onToday={() => setCurrentDate(new Date())}
                onViewMode={setViewMode}
                onDate={setCurrentDate}
                searchBox={searchBox}
                searchActive={Boolean(search.trim())}
                onOptimize={includesMe ? () => setOptimizeDay(currentDate) : undefined}
                canOptimize={optimizeItems.length >= 2}
                monthCount={monthCount}
            />

            {loadError && (
                <div className="pl-error" role="alert">
                    <AlertCircle size={16} />
                    <span>{loadError}</span>
                    <button type="button" onClick={refresh}>Try again</button>
                </div>
            )}

            {moveError && (
                <div className="pl-error" role="alert">
                    <AlertCircle size={16} />
                    <span>{moveError}</span>
                    <button type="button" onClick={clearMoveError}>Dismiss</button>
                </div>
            )}

            <div
                className="pl-scroll"
                ref={scrollRef}
                onDragOver={move.onScrollDragOver}
            >
                {viewMode === 'day' && (
                    <div className="pl-grid pl-grid--day">
                        <DayColumn key={dayKey(currentDate)} day={currentDate} items={itemsFor(currentDate)} {...dayProps} />
                    </div>
                )}

                {viewMode === 'week' && (
                    <div className={`pl-grid pl-grid--week${weekendQuiet ? ' is-quiet-weekend' : ''}`}>
                        {weekdays.map(day => <DayColumn key={dayKey(day)} day={day} items={itemsFor(day)} onOptimize={includesMe ? setOptimizeDay : undefined} {...dayProps} />)}
                        <WeekendRail days={weekendDays} itemsFor={itemsFor} quiet={weekendQuiet} hasToday={weekendHasToday} {...dayProps} />
                    </div>
                )}

                {viewMode === 'month' && (
                    <MonthGrid
                        weeks={monthWeeks}
                        currentDate={currentDate}
                        today={today}
                        itemsFor={itemsFor}
                        move={move}
                        onAdd={onAdd}
                        onEdit={editor.openEdit}
                        editable={isMine}
                        showOwner={showOwner}
                        onShowDay={(day) => { setCurrentDate(new Date(day)); setViewMode('day'); }}
                    />
                )}
            </div>

            {/* A finger has no drag image of its own, and the card it picked up
                is somewhere under it. This is what it is holding. */}
            {drag?.source === 'touch' && (
                <div className="pl-ghost" ref={ghostRef} aria-hidden="true">
                    <span
                        className="pl-typedot"
                        style={{ background: activityColor(drag.item.activityType) }}
                    />
                    <span className="pl-ghost-name">{customerName(drag.item)}</span>
                    <span className="pl-ghost-time">{timeLabel(drag.item.startTime)}</span>
                </div>
            )}

            {/* A keyboard move happens entirely off screen for anyone using a
                reader — this is the only place it is spoken. */}
            <div className="pl-live" role="status" aria-live="polite">{announcement}</div>

            <div className="pl-legend">
                {Object.keys(ACTIVITY_COLORS).map(type => (
                    <span className="pl-lg" key={type}>
                        <span className="pl-typedot" style={{ background: ACTIVITY_COLORS[type] }} aria-hidden="true" />
                        {type}
                    </span>
                ))}
            </div>

            {editor.showAddModal && (
                <ActivityDialog editor={editor} customerOptions={effectiveCustomerOptions} isDropdownLoading={isDropdownLoading} itemsFor={ownItemsFor} />
            )}

            {optimizeDay && (
                <OptimizeRouteDialog
                    items={optimizeItemsFor(optimizeDay)}
                    dayTitle={relativeDayLabel(optimizeDay, today) || shortDayTitle(optimizeDay)}
                    onClose={() => setOptimizeDay(null)}
                    onChanged={onScheduleChange}
                />
            )}

            {editor.showDeleteModal && (
                <DeleteActivityDialog
                    onClose={editor.closeDelete}
                    onConfirm={editor.confirmDelete}
                    deleting={editor.deleting}
                    error={editor.deleteError}
                />
            )}
        </div>
    );
};

export default SalesPlannerTab;
